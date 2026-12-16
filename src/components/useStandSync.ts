"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { answerLink, directSupported, finishLink, startLink, type Link } from "@/components/directLink";
import { clockNow } from "@/components/useMetronome";
import type { SharedClick, SyncSignal, SyncState } from "@/lib/standSyncTypes";

export type SyncRole = "off" | "leading" | "following";
type Place = { item?: string; section?: string; offset?: number; bpm?: number; metro?: SharedClick | null };

const ID_KEY = "stand-device-id";
const NAME_KEY = "stand-sync-name";
const ROLE_KEY = "stand-sync-role";

/** A random id. crypto.randomUUID is missing in older iOS and some in-app browsers. */
function newId(): string {
  try {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {}
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join("-");
}

/** This device's id for band sync, kept across reloads so a leader who refreshes still leads. */
function deviceId(): string {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = newId();
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return newId();
  }
}
const load = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const save = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
};

/**
 * How often to check the server, kept low so Netlify usage stays small: songs and moves only ever travel
 * over direct Wi-Fi links. The server just says who's leading and passes on one setup message each way.
 * The leader checks every 10 seconds (to answer stands that want to link); a linked follower rarely
 * (its link closes on its own when the leader leaves); everyone else now and then, to spot a leader.
 */
const FOLLOW_MS = 30000;
const FOLLOW_DIRECT_MS = 60000;
const LEAD_MS = 10000;
const IDLE_MS = 30000;
const HEARTBEAT_MS = 60000;
/** Give up on a direct link that hasn't opened by then (the leader answers within about 10 s). */
const LINK_TIMEOUT_MS = 20000;
/** After a failed direct link, try again this much later (the band might move to another network). */
const RETRY_MS = 180000;

/** How a follower is getting the leader's moves. */
export type SyncLink = "none" | "connecting" | "direct" | "unlinked";

/**
 * Band sync: one stand leads, the others follow its song, part, key and tempo.
 * Followers link straight to the leader over the Wi-Fi; there's no following over the internet.
 * `channel` is "serviceTypeId/planId"; `link` is the public stand link's code, when opened from one.
 */
export function useStandSync(channel: string | null, link?: string) {
  const [server, setServer] = useState<SyncState | null>(null);
  const [fromLeader, setFromLeader] = useState<SyncState | null>(null);
  const [role, setRoleState] = useState<SyncRole>("off");
  const [name, setNameState] = useState("");
  const [error, setError] = useState("");
  const [conn, setConn] = useState<SyncLink>("none");
  const [followers, setFollowers] = useState(0);
  const id = useRef("");
  // Answers can arrive out of order: keep only the newest version seen. Unchanged answers keep the
  // same object, so nothing on the stand moves for them.
  const newest = useRef<SyncState | null>(null);
  const take = useCallback((s: SyncState) => {
    const old = newest.current;
    if (old && s.v < old.v) return false;
    if (old && s.v === old.v && s.leader?.id === old.leader?.id) return true;
    newest.current = s;
    setServer(s);
    return true;
  }, []);
  const roleRef = useRef(role);
  roleRef.current = role;
  const connRef = useRef(conn);
  connRef.current = conn;

  const storeKey = channel ? `${ROLE_KEY}:${channel}` : "";
  const setRole = useCallback(
    (r: SyncRole) => {
      setRoleState(r);
      if (storeKey) save(storeKey, r === "off" ? null : r);
    },
    [storeKey],
  );

  useEffect(() => {
    id.current = deviceId();
    setNameState(load(NAME_KEY) ?? "");
    // Signed-in musicians lead under their own name unless they chose another.
    if (!load(NAME_KEY))
      fetch("/api/me")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d?.user?.name && d.user.name !== "Team" && setNameState((n) => n || d.user.name))
        .catch(() => {});
  }, []);
  // Pick up where this device left off (a reload mid-service keeps leading or following).
  useEffect(() => {
    const r = storeKey ? (load(storeKey) as SyncRole | null) : null;
    setRoleState(r === "leading" || r === "following" ? r : "off");
  }, [storeKey]);
  const setName = (n: string) => {
    setNameState(n);
    save(NAME_KEY, n.trim() || null);
  };

  const url = channel ? `/api/public/sync/${channel}` : "";
  const headers = useCallback(
    (): HeadersInit => ({ "Content-Type": "application/json", ...(link ? { "x-stand-link": link } : {}) }),
    [link],
  );

  const post = useCallback(
    async (body: object): Promise<SyncState | null> => {
      if (!url) return null;
      try {
        const r = await fetch(url, { method: "POST", headers: headers(), body: JSON.stringify({ id: id.current, ...body }) });
        const d = await r.json().catch(() => ({}));
        if (d.state) take(d.state);
        if (!r.ok) {
          setError(d.error || "Band sync isn't available right now.");
          return null;
        }
        setError("");
        return d.state;
      } catch {
        setError("Can't reach band sync. Check the internet connection.");
        return null;
      }
    },
    [url, headers, take],
  );

  /* ------------------------- Leader: direct links ------------------------- */

  const peers = useRef(new Map<string, Link>());
  const place = useRef<Place>({});
  const leaderName = useRef("Leader");
  const seq = useRef(0);
  const message = () =>
    JSON.stringify({ type: "state", seq: ++seq.current, leader: { id: id.current, name: leaderName.current }, ...place.current });
  const broadcast = useCallback(() => {
    const msg = message();
    for (const p of peers.current.values()) if (p.channel?.readyState === "open") p.channel.send(msg);
  }, []);
  const countPeers = () => setFollowers([...peers.current.values()].filter((p) => p.channel?.readyState === "open").length);
  const dropPeers = useCallback(() => {
    for (const p of [...peers.current.values()]) p.close();
    peers.current.clear();
    setFollowers(0);
  }, []);
  const onOffer = useCallback(
    async (sig: SyncSignal) => {
      try {
        peers.current.get(sig.from)?.close();
        const { link, answer } = await answerLink(
          sig.data,
          (l) => {
            countPeers();
            // Bring the new stand up to date at once.
            if (l.channel?.readyState === "open") l.channel.send(message());
          },
          // Clock check from a follower: answer with this stand's time, at once.
          (l, data) => {
            const m = JSON.parse(data) as { type?: string; t0?: number };
            if (m.type === "ping" && l.channel?.readyState === "open")
              l.channel.send(JSON.stringify({ type: "pong", t0: m.t0, t1: clockNow() }));
          },
          () => {
            if (peers.current.get(sig.from) === link) peers.current.delete(sig.from);
            countPeers();
          },
        );
        peers.current.set(sig.from, link);
        await post({ action: "signal", to: sig.from, data: answer });
      } catch {
        /* that stand can't link; it shows how to fix it */
      }
    },
    [post],
  );
  useEffect(() => {
    if (role !== "leading") dropPeers();
  }, [role, dropPeers]);

  /* ------------------------ Follower: direct link ------------------------ */

  const mine = useRef<{ link: Link; leader: string; opened: boolean } | null>(null);
  const failedAt = useRef<Record<string, number>>({});
  const lastSeq = useRef(-1);
  // How far the leader's clock is ahead of this one (ms), from the quickest of recent round trips.
  const [clockOffset, setClockOffset] = useState<number | null>(null);
  const [clockRtt, setClockRtt] = useState<number | null>(null);
  const samples = useRef<{ rtt: number; offset: number }[]>([]);
  const pinger = useRef(0);
  const stopPinging = () => {
    window.clearTimeout(pinger.current);
    samples.current = [];
    setClockOffset(null);
  };
  const linking = useRef(false);
  const leaderRef = useRef<string | null>(null);
  const dropMine = useCallback(() => {
    const m = mine.current;
    mine.current = null;
    m?.link.close();
    stopPinging();
    setFromLeader(null);
    setConn((c) => (c === "none" ? c : "unlinked"));
  }, []);
  const linkTo = useCallback(
    async (leader: string) => {
      if (!directSupported()) return setConn("unlinked");
      if (mine.current || linking.current) return;
      linking.current = true;
      lastSeq.current = -1;
      setConn("connecting");
      try {
        const { link, offer } = await startLink(
          (data) => {
            if (mine.current?.link !== link) return;
            const m = JSON.parse(data) as SyncState & { type: string; seq: number; t0: number; t1: number };
            if (m.type === "pong") {
              // Round trip there and back; the leader read its clock about halfway.
              const now = clockNow();
              const rtt = now - m.t0;
              if (rtt < 0 || rtt > 2000) return;
              samples.current = [...samples.current, { rtt, offset: m.t1 - (m.t0 + now) / 2 }].slice(-12);
              const best = samples.current.reduce((a, b) => (b.rtt < a.rtt ? b : a));
              setClockOffset((o) => (o !== null && Math.abs(o - best.offset) < 1 ? o : best.offset));
              setClockRtt(Math.round(best.rtt));
              return;
            }
            if (m.type !== "state" || m.seq <= lastSeq.current) return;
            lastSeq.current = m.seq;
            setFromLeader({
              v: m.seq,
              leader: m.leader,
              item: m.item,
              section: m.section,
              offset: m.offset,
              bpm: m.bpm,
              metro: m.metro ?? null,
            });
          },
          () => {
            if (mine.current?.link !== link) return;
            mine.current.opened = true;
            setConn("direct");
            // Check the clocks: a quick burst to start, then now and then (clocks drift a little).
            let sent = 0;
            const ping = () => {
              if (mine.current?.link !== link || link.channel?.readyState !== "open") return;
              link.channel.send(JSON.stringify({ type: "ping", t0: clockNow() }));
              sent++;
              pinger.current = window.setTimeout(ping, sent < 10 ? 150 : 5000);
            };
            ping();
          },
          () => {
            if (mine.current?.link !== link) return;
            stopPinging();
            if (!mine.current.opened) failedAt.current[leader] = Date.now();
            mine.current = null;
            setFromLeader(null);
            setConn(roleRef.current === "following" ? "unlinked" : "none");
          },
        );
        linking.current = false;
        // Stopped following (or the leader changed) while this was being set up.
        if (roleRef.current !== "following" || leaderRef.current !== leader) {
          link.close();
          return;
        }
        mine.current = { link, leader, opened: false };
        await post({ action: "signal", to: leader, data: offer });
        setTimeout(() => {
          if (mine.current?.link === link && !mine.current.opened) link.close();
        }, LINK_TIMEOUT_MS);
      } catch {
        linking.current = false;
        failedAt.current[leader] = Date.now();
        mine.current = null;
        setConn("unlinked");
      }
    },
    [post],
  );
  const onAnswer = useCallback(async (sig: SyncSignal) => {
    const m = mine.current;
    if (!m || m.leader !== sig.from || m.opened) return;
    try {
      await finishLink(m.link, sig.data);
    } catch {
      m.link.close();
    }
  }, []);

  // Follow the right leader: link to them, or let go when they change or leave.
  const leaderId = server?.leader?.id ?? null;
  const [retry, setRetry] = useState(0);
  leaderRef.current = leaderId;
  useEffect(() => {
    if (role !== "following") {
      dropMine();
      setConn("none");
      return;
    }
    if (mine.current && mine.current.leader !== leaderId) dropMine();
    if (!leaderId || leaderId === id.current) return setConn((c) => (mine.current ? c : "unlinked"));
    if (mine.current || linking.current) return;
    // Link now (also again right after a working link dropped), or retry a failed one in a while.
    const wait = RETRY_MS - (Date.now() - (failedAt.current[leaderId] ?? 0));
    if (wait <= 0) {
      linkTo(leaderId);
      return;
    }
    setConn("unlinked");
    const t = window.setTimeout(() => setRetry((n) => n + 1), wait);
    return () => window.clearTimeout(t);
  }, [role, leaderId, linkTo, dropMine, conn, retry]);

  /* ----------------------------- Server checks ---------------------------- */

  useEffect(() => {
    if (!url) return;
    let live = true;
    let timer = 0;
    const every = () =>
      roleRef.current === "leading"
        ? LEAD_MS
        : roleRef.current === "following"
          ? connRef.current === "direct"
            ? FOLLOW_DIRECT_MS
            : FOLLOW_MS
          : IDLE_MS;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const inbox = roleRef.current !== "off" && id.current ? `?inbox=${id.current}` : "";
          const r = await fetch(url + inbox, { headers: headers(), cache: "no-store" });
          if (r.ok && live) {
            const s = (await r.json()) as SyncState & { signals?: SyncSignal[] };
            const { signals, ...state } = s;
            // Someone else took over, or the leader left.
            if (take(state) && roleRef.current === "leading" && state.leader?.id !== id.current) {
              setRole("off");
              setError(state.leader ? `${state.leader.name} is leading now.` : "");
            }
            for (const sig of signals ?? []) {
              const type = (JSON.parse(sig.data) as { type?: string }).type;
              if (type === "offer" && roleRef.current === "leading") onOffer(sig);
              if (type === "answer" && roleRef.current === "following") onAnswer(sig);
            }
          }
        } catch {
          /* try again next time */
        }
      }
      if (live) timer = window.setTimeout(poll, every());
    };
    poll();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // A new link state changes how often to check; the loop picks that up on its next round.
  }, [url, headers, role, setRole, take, onOffer, onAnswer]);
  // While a stand is linking, check for the leader's answer straight away rather than in 2 seconds.
  useEffect(() => {
    if (conn !== "connecting" || !url) return;
    const t = window.setInterval(async () => {
      try {
        const r = await fetch(`${url}?inbox=${id.current}`, { headers: headers(), cache: "no-store" });
        const s = (await r.json()) as { signals?: SyncSignal[] };
        for (const sig of s.signals ?? []) if ((JSON.parse(sig.data) as { type?: string }).type === "answer") onAnswer(sig);
      } catch {
        /* the regular check will pick it up */
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [conn, url, headers, onAnswer]);

  /* ------------------------------- Actions ------------------------------- */

  const lead = useCallback(
    async (force = false) => {
      leaderName.current = name.trim() || "Leader";
      const s = await post({ action: "lead", name: leaderName.current, force });
      if (s?.leader?.id === id.current) setRole("leading");
      return Boolean(s);
    },
    [post, name, setRole],
  );
  const stop = useCallback(async () => {
    if (roleRef.current === "leading") await post({ action: "stop" });
    setRole("off");
    setError("");
  }, [post, setRole]);
  const follow = useCallback(() => {
    setError("");
    setRole("following");
  }, [setRole]);

  // As the leader: share each change right away over the direct links, and check in with the server
  // now and then so stands can find us.
  const sent = useRef("");
  const publish = useCallback(
    (p: Place) => {
      place.current = p;
      if (roleRef.current !== "leading") return;
      const json = JSON.stringify(p);
      if (json === sent.current) return;
      sent.current = json;
      broadcast();
    },
    [broadcast],
  );
  useEffect(() => {
    if (role !== "leading") {
      sent.current = "";
      return;
    }
    if (server?.leader?.id === id.current) leaderName.current = server.leader.name;
    sent.current = JSON.stringify(place.current);
    post({ action: "update", ...place.current });
    const t = window.setInterval(() => post({ action: "update", ...place.current }), HEARTBEAT_MS);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role, post]);

  // What the stand follows: only the leader's own messages over the direct link.
  const state = role === "following" ? (conn === "direct" ? fromLeader : null) : server;
  const [rev, setRev] = useState(0);
  useEffect(() => setRev((r) => r + 1), [state]);
  const leader = server?.leader ?? null;
  return {
    enabled: Boolean(channel),
    role,
    state,
    /** Goes up each time there's something new to follow. */
    rev,
    leader,
    /** Someone else is leading. */
    otherLeader: leader && leader.id !== id.current ? leader : null,
    name,
    setName,
    error,
    lead,
    follow,
    stop,
    publish,
    /** Following: whether this stand is linked to the leader's. */
    conn,
    /** Try linking to the leader again now (after a failed try). */
    retryLink: () => {
      failedAt.current = {};
      setRetry((n) => n + 1);
    },
    /** Leading: stands linked directly over the Wi-Fi. */
    followers,
    /** Following directly: how far the leader's clock is ahead of this stand's (ms), once measured. */
    clockOffset: conn === "direct" ? clockOffset : null,
    /** The quickest round trip to the leader (ms): the clocks match to within half of it. */
    clockRtt: conn === "direct" && clockOffset !== null ? clockRtt : null,
  };
}
