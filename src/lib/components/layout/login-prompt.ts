// The layout's login dialog, which registers itself here once mounted, so that a list can open it
// when a visitor asks for a change.
// A successful login may open the requested editor. Writes still need confirmation there.
type ShowLogin = (openEditor?: () => void) => void;
let showLogin: ShowLogin | undefined;

export function registerLoginDialog(show: ShowLogin): () => void {
    showLogin = show;
    return () => (showLogin = undefined);
}

export function askToLogIn(openEditor?: () => void): void {
    showLogin?.(openEditor);
}
