"""Play a live call through this PC's speakers, so the owner can hear it as it happens.

Joins the room as a hidden, listen-only participant (publishes nothing, the agents can't see it),
subscribes to every audio track and plays each one on its own output stream (the PC mixes them).
"""
from __future__ import annotations

import asyncio
import os

LISTENER = "owner-listener"
RATE = 48000


def listener_token(room: str) -> str:
    from livekit import api

    return (api.AccessToken().with_identity(LISTENER).with_name("Listener")
            .with_grants(api.VideoGrants(room_join=True, room=room, hidden=True, can_subscribe=True,
                                         can_publish=False, can_publish_data=False)).to_jwt())


async def listen(room: str, stop: asyncio.Event) -> None:
    """Play the room's audio until `stop` is set. Never raises: a speaker problem must not end the call."""
    try:
        import numpy as np
        import sounddevice as sd
        from livekit import rtc
    except Exception as e:  # pragma: no cover
        print(f"[listen] can't play audio here ({e}); the call still records to call.ogg")
        return

    r = rtc.Room()
    streams: list = []
    tasks: list[asyncio.Task] = []

    async def pump(track) -> None:
        out = sd.OutputStream(samplerate=RATE, channels=1, dtype="int16")
        out.start()
        streams.append(out)
        async for ev in rtc.AudioStream(track, sample_rate=RATE, num_channels=1):
            if stop.is_set():
                break
            await asyncio.to_thread(out.write, np.frombuffer(ev.frame.data, dtype=np.int16))

    def on_track(track, _pub, participant) -> None:
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            print(f"[listen] now playing {participant.identity}")
            tasks.append(asyncio.create_task(pump(track)))

    r.on("track_subscribed", on_track)
    try:
        await r.connect(os.environ["LIVEKIT_URL"], listener_token(room))
        print("[listen] listening on your speakers")
        await stop.wait()
    except Exception as e:
        print(f"[listen] stopped early ({e}); the call still records to call.ogg")
    finally:
        for t in tasks:
            t.cancel()
        try:
            await r.disconnect()
        except Exception:
            pass
        for s in streams:
            try:
                s.stop(); s.close()
            except Exception:
                pass
