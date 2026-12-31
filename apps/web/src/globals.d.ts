interface Window {
  /** Development only: where a port is on the screen. */
  __locatePort?: (portId: string) => { x: number; y: number } | null;
}
