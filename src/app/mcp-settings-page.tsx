import { useState } from "react";
import { Bot, Check, Copy, Radio, ShieldCheck } from "lucide-react";
import { useArchiveCommands, useProjects } from "../data/archive-react";
import { useMcpProjectMutationPending, useMcpStatus, useSetMcpAgentNotes, useSetMcpProject } from "../data/mcp-react";
import { orderedProjectOptions } from "../features/projects/projects-model";
import type { ProjectSummary } from "../persistence/archive-client";
import {
	createClaudeCliCommand,
	createClaudeMcpConfig,
	createCodexMcpConfig,
	createCursorMcpConfig,
	resolveMcpEndpoint
} from "./agent-config";
import { McpRecentlyUsedError, type AgentAccessStatus } from "./mcp-access";
import { McpRetargetDialog } from "./mcp-retarget-dialog";

export const MCP_SETTINGS_PATH = "/settings/mcp";
export type { AgentAccessStatus } from "./mcp-access";

const AGENT_CLIENTS = [
	{ id: "claude-cli", label: "Claude Code (command)", destination: "Run in a terminal", createConfig: createClaudeCliCommand },
	{ id: "claude-json", label: "Claude Code (project file)", destination: "Add to .mcp.json in the project root", createConfig: createClaudeMcpConfig },
	{ id: "codex", label: "Codex", destination: "Add to ~/.codex/config.toml", createConfig: createCodexMcpConfig },
	{ id: "cursor", label: "Cursor", destination: "Add to .cursor/mcp.json", createConfig: createCursorMcpConfig }
] as const;

function CopyButton({ text, label }: { text: string; label: string }) {
	const [copied, setCopied] = useState(false);
	const copy = async (): Promise<void> => {
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1600);
		} catch {
			setCopied(false);
		}
	};
	return <button className="btn btn-secondary mcp-copy" type="button" onClick={() => { void copy(); }}>{copied ? <><Check aria-hidden="true" /> Copied</> : <><Copy aria-hidden="true" /> {label}</>}</button>;
}

function AgentSetup({ endpoint }: { endpoint: string }) {
	const [clientId, setClientId] = useState<string>(AGENT_CLIENTS[0].id);
	const client = AGENT_CLIENTS.find(option => option.id === clientId) ?? AGENT_CLIENTS[0];
	const config = client.createConfig(endpoint);
	return (
		<section className="mcp-settings-section" aria-labelledby="agentConfigTitle">
			<div className="mcp-section-heading"><span className="mcp-section-icon" aria-hidden="true"><Bot /></span><span><strong id="agentConfigTitle">Connect an agent</strong><small>Set this up once. Project changes happen here in Bus Lens.</small></span></div>
			<div className="mcp-setup-controls">
				<label><span>Client</span><select value={client.id} onChange={event => { const nextId = event.currentTarget.value; setClientId(nextId); }}>
					{AGENT_CLIENTS.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
				</select></label>
				<CopyButton key={client.id} text={config} label="Copy" />
			</div>
			<small className="mcp-setup-destination">{client.destination}</small>
			<pre className="mcp-setup-config">{config}</pre>
		</section>
	);
}

function relativeTime(value: string): string {
	const seconds = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 1000));
	if (seconds < 5) return "just now";
	if (seconds < 60) return `${seconds}s ago`;
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

function ProjectRouting({ projects, status, busy, onSelect }: { projects: readonly ProjectSummary[]; status: AgentAccessStatus; busy: boolean; onSelect: (project: ProjectSummary) => void }) {
	const projectsById = new Map(projects.map(project => [project.id, project]));
	return (
		<section className="mcp-settings-section" aria-labelledby="mcpProjectTitle">
			<div className="mcp-section-heading"><span className="mcp-section-icon" aria-hidden="true"><Radio /></span><span><strong id="mcpProjectTitle">MCP project</strong><small>The endpoint reads one project until you move it.</small></span></div>
			<div className="mcp-project-list">{orderedProjectOptions(projects).map(option => {
				const project = projectsById.get(option.value)!;
				const selected = project.id === status.project.id;
				return <div className="mcp-project-row" data-selected={selected || undefined} key={project.id}>
					<span className="mcp-project-indicator" aria-hidden="true" /><span><strong>{option.label}</strong><small>{selected ? "Serving MCP now" : "Available"}</small></span>
					{selected ? <span className="mcp-project-current"><Check aria-hidden="true" /> Current</span> : <button className="btn btn-secondary" type="button" disabled={busy} onClick={() => onSelect(project)}>Use for MCP</button>}
				</div>;
			})}</div>
		</section>
	);
}

function AgentAccessPanel() {
	const commands = useArchiveCommands();
	const projectsQuery = useProjects();
	const statusQuery = useMcpStatus();
	const setProjectMutation = useSetMcpProject();
	const setNotesMutation = useSetMcpAgentNotes();
	const busy = useMcpProjectMutationPending();
	const [error, setError] = useState<string | null>(null);
	const [confirmation, setConfirmation] = useState<Readonly<{ status: AgentAccessStatus; target: ProjectSummary }> | null>(null);
	const status = statusQuery.data ?? null;
	const visibleError = error ?? (statusQuery.isError && !status ? "The local MCP service did not respond." : null);
	const projects = projectsQuery.data ?? [];
	const activeProjectId = commands.activeProjectId() ?? "default";
	const activeProject = projects.find(project => project.id === activeProjectId);
	const endpoint = resolveMcpEndpoint(status?.endpoint, window.location.origin);
	const mismatchedProject = status && activeProject && activeProject.id !== status.project.id ? activeProject : null;
	const checking = statusQuery.isPending;
	const running = status?.status === "running";
	const stateLabel = running ? "Running" : status ? "Stopped" : checking ? "Checking" : "Unavailable";
	const changeProject = async (project: ProjectSummary, force: boolean): Promise<void> => {
		setError(null);
		try {
			await setProjectMutation.mutateAsync({ projectId: project.id, force });
			setConfirmation(null);
		} catch (changeError) {
			if (changeError instanceof McpRecentlyUsedError) setConfirmation({ status: changeError.status, target: project });
			else setError(changeError instanceof Error ? changeError.message : "Could not change the MCP project.");
		}
	};
	const updateNotes = async (enabled: boolean): Promise<void> => {
		if (!status) return;
		const projectId = status.project.id;
		setError(null);
		try {
			await setNotesMutation.mutateAsync({ projectId, enabled });
		} catch (notesError) {
			setError(notesError instanceof Error ? notesError.message : "Could not update agent note access.");
		}
	};
	return <>
		<section className={`mcp-state-card ${running ? "running" : checking ? "checking" : "offline"}`}>
			<div className="mcp-state-signal"><span aria-hidden="true" /><small>{stateLabel}</small></div>
			<div>
				<span className="eyebrow">Global MCP endpoint</span>
				<h2>{status?.project.name ?? (checking ? "Checking status" : "No project status")}</h2>
				{mismatchedProject ? <p>Bus Lens has <strong>{mismatchedProject.name}</strong> open, but MCP requests go to <strong>{status?.project.name}</strong>.</p>
					: status ? <p>All MCP requests are routed to this project.</p>
					: checking ? null : <p>Bus Lens could not read the MCP service status.</p>}
				{status ? <div className="mcp-endpoint"><code>{endpoint}</code><CopyButton text={endpoint} label="Copy URL" /></div> : null}
			</div>
			{mismatchedProject ? <button className="btn btn-warning" type="button" disabled={busy} onClick={() => { void changeProject(mismatchedProject, false); }}>Use {mismatchedProject.name} for MCP</button> : null}
		</section>
		{visibleError ? <p className="conversion-error mcp-error" role="alert">{visibleError}</p> : null}
		{status ? <ProjectRouting projects={projects} status={status} busy={busy} onSelect={project => { void changeProject(project, false); }} /> : null}
		{status ? <section className="mcp-settings-section" aria-labelledby="mcpAccessTitle">
			<div className="mcp-section-heading"><span className="mcp-section-icon" aria-hidden="true"><ShieldCheck /></span><span><strong id="mcpAccessTitle">Access</strong><small>Analysis is read-only. Agent notes are the only optional write.</small></span></div>
			<label className="agent-notes-toggle"><span><strong>Allow agent-authored notes</strong><small>Agents can append evidence-linked notes in {status.project.name}.</small></span><input type="checkbox" checked={status.agentNotes === "enabled"} disabled={setNotesMutation.isPending} onChange={event => { const enabled = event.currentTarget.checked; void updateNotes(enabled); }} /></label>
		</section> : null}
		{status ? <section className="mcp-settings-section" aria-labelledby="mcpClientsTitle">
			<div className="mcp-section-heading"><span className="mcp-section-icon mcp-client-count" aria-hidden="true">{status.recentClients.length}</span><span><strong id="mcpClientsTitle">Recent clients</strong><small>Self-reported MCP activity for the current target.</small></span></div>
			{status.recentClients.length ? <ul className="mcp-client-list">{status.recentClients.map(client => <li key={`${client.reportedClientName}-${client.reportedClientVersion ?? ""}`}><span><strong>{client.reportedClientName}{client.reportedClientVersion ? ` ${client.reportedClientVersion}` : ""}</strong><small>{client.protocolVersion}</small></span><time dateTime={client.lastSeenAt}>{relativeTime(client.lastSeenAt)}</time></li>)}</ul> : <p className="mcp-empty">No client has used MCP since this project was selected.</p>}
		</section> : null}
		<AgentSetup endpoint={endpoint} />
		{status ? <details className="mcp-technical"><summary>Technical details</summary><dl><div><dt>Server</dt><dd>{status.serverName} {status.serverVersion}</dd></div><div><dt>Protocol versions</dt><dd>{status.supportedProtocolEras.join(", ")}</dd></div></dl></details> : null}
		<McpRetargetDialog status={confirmation?.status ?? null} targetName={confirmation?.target.name ?? "project"} busy={busy} onCancel={() => setConfirmation(null)} onConfirm={() => { if (confirmation) void changeProject(confirmation.target, true); }} />
	</>;
}

export function McpSettingsPage() {
	return <main className="mcp-page"><div className="mcp-page-heading"><div><span className="eyebrow">Settings / MCP</span><h1>Agent access</h1><p>Choose the project exposed at the local MCP endpoint.</p></div><a className="btn btn-secondary" href="/">Back to workbench</a></div><AgentAccessPanel /></main>;
}
