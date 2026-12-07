// Writes a matrix of GainNode gains from the main thread as a glide.
//
// HoastRotator (the sound field's rotation) and MatrixMultiplier (the zoom) each
// hold a matrix of GainNodes that changes 30 to 60 times a second while the view
// moves. Assigning gain.value steps every gain at the next render quantum, and
// the steps add up to a click train at the update rate. setTargetAtTime glides
// each gain to its new value instead, with no cancel, so overlapping updates are
// fine. Do not chase the glide with cancelAndHoldAtTime or with setValueAtTime
// plus cancelScheduledValues while the context runs: both glitch in Chrome 156.
//
// Where the glide starts matters in Firefox. Chrome and Safari start a glide from
// the gain's current value even when it reaches the audio thread after its start
// time. Firefox follows the curve from the start time instead, so a late glide
// lands partly as a step, up to the whole change in one sample. A glide
// started at currentTime is late in Firefox by as long as the main thread stays
// busy in that task, because currentTime does not advance while it is busy and
// the writes reach the audio thread only after it. The view update that writes
// the gains is followed by the frame's render in the same task, and the render
// of a large video frame takes tens of milliseconds there. So the writes wait
// until the task's script has finished (a microtask), and the start time is the
// context time read at the first update of the task plus the time spent since,
// plus one Firefox render block (256 frames). Measured with realtime renders in
// Firefox 151 and Chrome 157, 240 updates each with 0 to 32 ms of following
// work: no step in either browser, where the start at currentTime gave a step
// on 7 % (no work) to 100 % (8 ms or more) of the Firefox updates. The cost is
// 5.3 ms more lag behind the view in every browser.
//
// While the context is not running (before the first play, paused, or iOS's
// 'interrupted'), nothing removes past automation events, so a glide per write
// would pile up one event per gain, 83 a view update for the rotator, for as
// long as a paused phone kept moving. There each write replaces the gain's
// events with the one value instead. No sound is rendered, so the cancel
// cannot glitch, and the gains are right when the sound starts.

// a change is 90 % done in about 13 ms, well inside one 60 Hz view update
export const GAIN_TIME_CONSTANT_S = 1 / 180;
// After the last update, each gain is set to its target once more as a value
// (see settle_): 100 ms is 18 time constants, long after the glide converged.
// A gain whose automation ends in a glide stays on the per-sample path for good,
// even with the view still, which costs CPU in every browser and most in
// Firefox; as a SetValue it is a constant again, with no audible change.
const GAIN_SETTLE_MS = 100;
const START_LEAD_FRAMES = 256;

const nextMicrotask = typeof queueMicrotask === 'function'
    ? queueMicrotask
    : (fn) => Promise.resolve().then(fn);

export default class GainGlide {

    // forEachGain(fn) calls fn(audioParam, value) for every gain of the matrix,
    // with the value the matrix holds when it is called
    constructor(ctx, forEachGain) {
        this.ctx = ctx;
        this.forEachGain = forEachGain;
        this.pending_ = false;
        this.settleTimer_ = undefined;
        this.lastStart_ = 0;
    }

    // The matrix changed. Several changes in one task are written once, with
    // the matrix as it stands when the task's script has finished.
    update() {
        if (this.pending_) return;
        this.pending_ = true;
        const ctxTime = this.ctx.currentTime;
        const readAt = performance.now();
        nextMicrotask(() => {
            this.pending_ = false;
            if (this.ctx.state !== 'running') {
                this.replace_();
                return;
            }
            // never before the previous glide: the estimate can come out earlier
            // than the last one, and the older target would then be applied last
            const t = Math.max(this.lastStart_, ctxTime + (performance.now() - readAt) / 1000 +
                START_LEAD_FRAMES / this.ctx.sampleRate);
            this.lastStart_ = t;
            this.forEachGain((param, v) => param.setTargetAtTime(v, t, GAIN_TIME_CONSTANT_S));
            clearTimeout(this.settleTimer_);
            this.settleTimer_ = setTimeout(() => this.settle_(), GAIN_SETTLE_MS);
        });
    }

    settle_() {
        // a context stopped before audio time reached the last glide's start
        // would otherwise keep that glide after the value
        if (this.ctx.state !== 'running') {
            this.replace_();
            return;
        }
        const t = this.ctx.currentTime;
        this.forEachGain((param, v) => param.setValueAtTime(v, t));
    }

    // replace each gain's events with its value, for a context that is not running
    replace_() {
        const t = this.ctx.currentTime;
        this.lastStart_ = 0;
        this.forEachGain((param, v) => {
            param.cancelScheduledValues(t);
            param.setValueAtTime(v, t);
        });
    }
}
