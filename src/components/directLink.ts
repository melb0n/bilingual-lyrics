"use client";

/**
 * Direct Wi-Fi links between Music Stands (WebRTC data channels). Two stands trade one setup message
 * each way through the server, then talk straight to each other on the local network.
 */

/** A public address finder, used only to help two devices find each other; no song data goes through it. */
const ICE: RTCConfiguration = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
/** Most local addresses are found in well under a second; don't wait long for the public one. */
const GATHER_MS = 2500;

export const directSupported = () => typeof window !== "undefined" && "RTCPeerConnection" in window;

/** Wait until the connection has found its addresses, so the setup fits in one message. */
function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = setTimeout(done, GATHER_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}

export interface Link {
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  close(): void;
}

function wrap(pc: RTCPeerConnection, onGone: () => void): Link {
  let closed = false;
  const link: Link = {
    pc,
    channel: null,
    close() {
      if (closed) return;
      closed = true;
      try {
        link.channel?.close();
        pc.close();
      } catch {
        /* already closed */
      }
      onGone();
    },
  };
  pc.addEventListener("connectionstatechange", () => {
    if (["failed", "closed", "disconnected"].includes(pc.connectionState)) link.close();
  });
  return link;
}

/** Follower: start a link and return the offer to send to the leader. */
export async function startLink(
  onMessage: (data: string) => void,
  onOpen: () => void,
  onGone: () => void,
): Promise<{ link: Link; offer: string }> {
  const pc = new RTCPeerConnection(ICE);
  const link = wrap(pc, onGone);
  const ch = pc.createDataChannel("stand-sync");
  link.channel = ch;
  ch.onopen = onOpen;
  ch.onmessage = (e) => onMessage(String(e.data));
  ch.onclose = () => link.close();
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return { link, offer: JSON.stringify({ type: "offer", sdp: pc.localDescription?.sdp }) };
}

/** Follower: the leader's answer arrived. */
export async function finishLink(link: Link, answer: string) {
  const { sdp } = JSON.parse(answer) as { sdp: string };
  await link.pc.setRemoteDescription({ type: "answer", sdp });
}

/** Leader: answer a follower's offer. Returns the link and the answer to send back. */
export async function answerLink(
  offer: string,
  onOpen: (link: Link) => void,
  onMessage: (link: Link, data: string) => void,
  onGone: () => void,
): Promise<{ link: Link; answer: string }> {
  const pc = new RTCPeerConnection(ICE);
  const link = wrap(pc, onGone);
  pc.ondatachannel = (e) => {
    link.channel = e.channel;
    e.channel.onopen = () => onOpen(link);
    e.channel.onclose = () => link.close();
    e.channel.onmessage = (m) => onMessage(link, String(m.data));
    if (e.channel.readyState === "open") onOpen(link);
  };
  const { sdp } = JSON.parse(offer) as { sdp: string };
  await pc.setRemoteDescription({ type: "offer", sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  return { link, answer: JSON.stringify({ type: "answer", sdp: pc.localDescription?.sdp }) };
}
