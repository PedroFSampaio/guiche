// Slow down only after the API explicitly confirms an unauthenticated screen.
export function queuePollInterval(state: {login?: boolean; tvPending?: boolean; kioskPending?: boolean; kiosk?: boolean; me?: unknown}) {
    return state.login && !state.me && !state.tvPending && !state.kioskPending && !state.kiosk ? 30000 : 2000;
}
