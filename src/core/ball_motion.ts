/** Source center snap starts at frame 70, releases at frame 80, 30Hz.
 * snapProgress(elapsedSeconds) returns centre-to-QB transport [0,1].
 * Throw/handoff input unlocks only after SNAP_RECEIVE_SECONDS. */
export const SNAP_RECEIVE_SECONDS=.5;
export const SNAP_RELEASE_SECONDS=SNAP_RECEIVE_SECONDS*(10/31);
export const SNAP_FLIGHT_SECONDS=SNAP_RECEIVE_SECONDS-SNAP_RELEASE_SECONDS;
export function snapProgress(elapsed:number):number{
 return Math.min(1,Math.max(0,(elapsed-SNAP_RELEASE_SECONDS)/SNAP_FLIGHT_SECONDS));
}
