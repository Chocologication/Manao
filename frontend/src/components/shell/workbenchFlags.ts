export function isExperimentalTerminalEnabled(value: string | undefined): boolean {
  return value === 'true';
}

/** The agent stage ships switched off; the panel only exists when explicitly enabled. */
export function isAgentPanelEnabled(value: string | undefined): boolean {
  return value === 'true';
}
