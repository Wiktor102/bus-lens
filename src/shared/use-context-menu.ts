import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function useContextMenu(
	state: { clientX: number; clientY: number } | null,
	onClose: (restoreFocus?: boolean) => void,
	contextMenuSelector: string,
	submenuOpen = false
) {
	const menuRef = useRef<HTMLDivElement>(null);
	const [position, setPosition] = useState({ left: 10, top: 10 });

	useLayoutEffect(() => {
		if (!state || !menuRef.current) return;
		const edge = 10;
		const bounds = menuRef.current.getBoundingClientRect();
		const next = {
			left: Math.max(edge, Math.min(state.clientX, window.innerWidth - bounds.width - edge)),
			top: Math.max(edge, Math.min(state.clientY, window.innerHeight - bounds.height - edge))
		};
		setPosition(current => current.left === next.left && current.top === next.top ? current : next);
	}, [state, submenuOpen]);

	useEffect(() => {
		if (!state) return;
		const closeOnOutsideClick = (event: MouseEvent) => {
			if (!menuRef.current?.contains(event.target as Node)) onClose();
		};
		const closeOnEscape = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose(true);
		};
		const closeOnOutsideContextMenu = (event: MouseEvent) => {
			const target = event.target instanceof Element ? event.target : null;
			if (!target?.closest(contextMenuSelector)) onClose();
		};
		const closeOnResize = () => onClose();
		document.addEventListener("click", closeOnOutsideClick);
		document.addEventListener("contextmenu", closeOnOutsideContextMenu);
		document.addEventListener("keydown", closeOnEscape);
		window.addEventListener("resize", closeOnResize);
		return () => {
			document.removeEventListener("click", closeOnOutsideClick);
			document.removeEventListener("contextmenu", closeOnOutsideContextMenu);
			document.removeEventListener("keydown", closeOnEscape);
			window.removeEventListener("resize", closeOnResize);
		};
	}, [onClose, state, contextMenuSelector]);

	return { menuRef, position };
}
