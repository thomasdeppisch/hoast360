import * as dashjs from 'dashjs';

// Fills video.js's qualityLevels() list from dash.js's video renditions, so the
// quality menu (videojs-http-source-selector) has entries for a DASH stream,
// and lets a pick in that menu drive dash.js.
//
// The menu sets `enabled` on every level and sends no event of its own: true on
// the one picked and false on the others, or true on all of them for Auto. So
// dash.js is driven from the level's enabled setter. The menu marks the entry
// whose index is the list's selectedIndex and rebuilds on the list's 'change'
// event, so the rendition dash.js plays is reported back that way.
//
// videojs-contrib-dash creates player.dash only once the source is being
// loaded, which can be after this is called, so it also tries again on
// loadstart and loadedmetadata.
export default function attachDashQualityLevelBridge(player) {
    if (!player || typeof player.qualityLevels !== 'function') {
        return;
    }

    const qualityLevels = player.qualityLevels();

    const attach = () => {
        const mediaPlayer = player.dash && player.dash.mediaPlayer;
        if (!mediaPlayer || mediaPlayer.__hoastQualityBridgeAttached) {
            return;
        }
        mediaPlayer.__hoastQualityBridgeAttached = true;

        const events = dashjs.MediaPlayer.events;
        let applyTimer = null;

        // Report the rendition dash.js plays as the list's selection, so the
        // menu marks it. force reports it even when the index has not moved,
        // which is needed after a pick of Auto: dash.js often keeps the
        // rendition it has, so nothing else would rebuild the menu, and it
        // would go on marking the rendition picked before.
        const reportSelection = (index, force) => {
            if (typeof index !== 'number' || index < 0) {
                return;
            }
            if (qualityLevels.selectedIndex === index && !force) {
                return;
            }
            qualityLevels.selectedIndex_ = index;
            qualityLevels.trigger({ type: 'change', selectedIndex: index });
        };

        // The levels outlive this dash.js player: HOAST360.reset() resets it
        // and a new source replaces it, while the levels stay in the list
        // until the next stream fills it. A pick that reaches a reset or
        // replaced player is dropped, since dash.js throws on it.
        const current = () => !player.isDisposed() && player.dash &&
            player.dash.mediaPlayer === mediaPlayer && mediaPlayer.isReady();
        player.one('dispose', () => clearTimeout(applyTimer));

        // One enabled level pins dash.js to that rendition; all (or none)
        // enabled is Auto, dash.js's own choice.
        const apply = () => {
            applyTimer = null;
            if (!current()) {
                return;
            }
            const enabled = [];
            for (let i = 0; i < qualityLevels.length; i++) {
                if (qualityLevels[i].enabled) {
                    enabled.push(i);
                }
            }
            const auto = enabled.length === 0 || enabled.length === qualityLevels.length;
            mediaPlayer.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: auto } } } });
            if (!auto) {
                mediaPlayer.setQualityFor('video', enabled[0], true);
            } else {
                reportSelection(mediaPlayer.getQualityFor('video'), true);
            }
        };

        const populate = () => {
            const renditions = mediaPlayer.getBitrateInfoListFor('video') || [];
            if (!renditions.length) {
                return;
            }
            // A new source brings a new dash.js player, and a new period its
            // own renditions.
            for (let i = qualityLevels.length - 1; i >= 0; i--) {
                qualityLevels.removeQualityLevel(qualityLevels[i]);
            }
            // Added in dash.js's order, so a list index is a dash.js quality index.
            renditions.forEach((rendition) => {
                let on = true;
                qualityLevels.addQualityLevel({
                    id: String(rendition.qualityIndex),
                    width: rendition.width,
                    height: rendition.height,
                    bandwidth: rendition.bitrate,
                    bitrate: rendition.bitrate,
                    enabled: (enable) => {
                        if (enable === undefined) {
                            return on;
                        }
                        on = enable;
                        // The menu sets every level in turn: act once, after the last.
                        if (!applyTimer) {
                            applyTimer = setTimeout(apply, 0);
                        }
                        return on;
                    }
                });
            });
            reportSelection(mediaPlayer.getQualityFor('video'), true);
        };

        // In a stream of several periods dash.js loads the next period ahead
        // and sends its quality events and its STREAM_INITIALIZED as well,
        // while the list and the menu describe the period being played. A
        // preloaded period sends only STREAM_ACTIVATED once it plays.
        const isActivePeriod = (streamId) => {
            try {
                const stream = mediaPlayer.getActiveStream();
                return !!stream && stream.getStreamInfo().id === streamId;
            } catch (e) {
                return false;
            }
        };

        // The rendition dash.js is about to switch to, which it announces also
        // while paused, and the one it has switched to.
        mediaPlayer.on(events.QUALITY_CHANGE_REQUESTED, (e) => {
            if (e && e.mediaType === 'video' && e.streamInfo && isActivePeriod(e.streamInfo.id)) {
                reportSelection(e.newQuality, true);
            }
        });
        mediaPlayer.on(events.QUALITY_CHANGE_RENDERED, (e) => {
            if (e && e.mediaType === 'video' && isActivePeriod(e.streamId)) {
                reportSelection(e.newQuality);
            }
        });
        const populatePeriod = (e) => {
            if (e && e.streamInfo && isActivePeriod(e.streamInfo.id)) {
                populate();
            }
        };
        mediaPlayer.on(events.STREAM_INITIALIZED, populatePeriod);
        mediaPlayer.on(events.STREAM_ACTIVATED, populatePeriod);
        // In case the stream is initialized already; dash.js throws if not.
        try {
            populate();
        } catch (e) { /* STREAM_INITIALIZED will populate the list */ }
    };

    attach();
    player.one('loadstart', attach);
    player.one('loadedmetadata', attach);
}
