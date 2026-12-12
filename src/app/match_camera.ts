export const CAMERA_STOPS = [0, .5, 1] as const;
export const cameraZoomClamp = (n: number) => Math.max(0, Math.min(1, n));
export function cycleCameraZoom(zoom: number): number {
  return CAMERA_STOPS.find((stop) => stop > zoom + .015) ?? 0;
}

export function broadcastCamera(zoom: number, high: { height: number; distance: number; lookAhead: number; fov: number }) {
  const t = cameraZoomClamp(zoom), eased = t * t * (3 - 2 * t);
  const mix = (a: number, b: number) => a + (b - a) * eased;
  return { height: mix(3.4, high.height), distance: mix(10.8, high.distance),
    lookAhead: mix(1.25, high.lookAhead), lookHeight: mix(.6, .5), fov: mix(65, high.fov), eased };
}
