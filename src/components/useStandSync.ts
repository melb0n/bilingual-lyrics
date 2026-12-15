"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SyncState } from "@/lib/standSyncTypes";

export type SyncRole = "off" | "leading" | "following";
type Place = { item?: string; section?: string; offset?: number; bpm?: number };

const ID_KEY = "stand-device-id";
const NAME_KEY = "stand-sync-name";
const ROLE_KEY = "stand-sync-role";

/** This device's id for band sync, kept across reloads so a leader who refreshes still leads. */
function deviceId(): string {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID();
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

/** How often to check where the leader is: often while following, now and then otherwise to spot a leader. */
const FOLLOW_MS = 2000;
const IDLE_MS = 20000;
const HEARTBEAT_MS = 30000;

/**
 * Band sync: one stand leads, the others follow its song, part, key and tempo.
 * `channel` is "serviceTypeId/planId"; `link` is the public stand link's code, when opened from one.
 */
export function useStandSync(channel: string | null, link?: string) {
  const [state, setState] = useState<SyncState | null>(null);
  const [role, setRoleState] = useState<SyncRole>("off");
  const [name, setNameState] = useState("");
  const [error, setError] = useState("");
  const id = useRef("");
  // Answers can arrive out of order: keep only the newest version seen.
  const newest = useRef(-1);
  const take = useCallback((s: SyncState) => {
    if (s.v < newest.current) return false;
    newest.current = s.v;
    setState(s);
    return true;
  }, []);
  const roleRef = useRef(role);
  roleRef.current = role;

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

  // Check where the leader is.
  useEffect(() => {
    if (!url) return;
    let live = true;
    let timer = 0;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const r = await fetch(url, { headers: headers(), cache: "no-store" });
          if (r.ok && live) {
            const s = (await r.json()) as SyncState;
            // Someone else took over, or the leader left.
            if (take(s) && roleRef.current === "leading" && s.leader?.id !== id.current) {
              setRole("off");
              setError(s.leader ? `${s.leader.name} is leading now.` : "");
            }
          }
        } catch {
          /* try again next time */
        }
      }
      if (live) timer = window.setTimeout(poll, roleRef.current === "following" ? FOLLOW_MS : IDLE_MS);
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
  }, [url, headers, role, setRole, take]);

  const lead = useCallback(
    async (force = false) => {
      const s = await post({ action: "lead", name: name.trim() || "Leader", force });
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

  // As the leader: share each change right away, and check in now and then so followers know we're here.
  const place = useRef<Place>({});
  const sent = useRef("");
  const publish = useCallback(
    (p: Place) => {
      place.current = p;
      if (roleRef.current !== "leading") return;
      const json = JSON.stringify(p);
      if (json === sent.current) return;
      sent.current = json;
      post({ action: "update", ...p });
    },
    [post],
  );
  useEffect(() => {
    if (role !== "leading") {
      sent.current = "";
      return;
    }
    sent.current = JSON.stringify(place.current);
    post({ action: "update", ...place.current });
    const t = window.setInterval(() => post({ action: "update", ...place.current }), HEARTBEAT_MS);
    return () => window.clearInterval(t);
  }, [role, post]);

  const leader = state?.leader ?? null;
  return {
    enabled: Boolean(channel),
    role,
    state,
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
  };
}
