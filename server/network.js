import os from "node:os";
import dgram from "node:dgram";

export const DISCOVERY_PORT = 8789;

export function lanInterfaces() {
  const result = [];
  const seen = new Set();
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family !== "IPv4" || address.internal) continue;
      if (address.address.startsWith("169.254.")) continue;
      if (seen.has(address.address)) continue;
      seen.add(address.address);
      result.push({
        name,
        address: address.address,
        netmask: address.netmask,
        cidr: address.cidr,
        mac: address.mac,
      });
    }
  }
  const score = (item) => {
    if (item.address.startsWith("192.168.")) return 0;
    if (item.address.startsWith("10.")) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(item.address)) return 2;
    return 3;
  };
  return result.sort((a, b) => score(a) - score(b));
}

export function lanUrls(port) {
  const urls = lanInterfaces().map((item) => `http://${item.address}:${port}`);
  return urls.length > 0 ? urls : [`http://127.0.0.1:${port}`];
}

function ipToInt(ip) {
  return ip.split(".").reduce((acc, part) => ((acc << 8) + Number(part)) >>> 0, 0);
}

function intToIp(value) {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");
}

export function broadcastAddresses() {
  const result = new Set(["255.255.255.255"]);
  for (const item of lanInterfaces()) {
    try {
      const ip = ipToInt(item.address);
      const mask = ipToInt(item.netmask);
      result.add(intToIp((ip | (~mask >>> 0)) >>> 0));
    } catch {
      /* noop */
    }
  }
  return [...result];
}

export async function fetchJson(url, options = {}) {
  const { method = "GET", body, headers, timeout = 3000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json", ...(headers || {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function pingHost(url, timeout = 1800) {
  try {
    const result = await fetchJson(`${url}/api/health`, { timeout });
    return result.ok && result.data ? result.data : null;
  } catch {
    return null;
  }
}

export function startDiscoveryResponder({ id, name, port, isMain }) {
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  let closed = false;

  socket.on("message", (buffer, remote) => {
    let data;
    try {
      data = JSON.parse(buffer.toString("utf8"));
    } catch {
      return;
    }
    if (!data || data.t !== "discover" || data.id === id) return;
    const reply = Buffer.from(
      JSON.stringify({
        t: "info",
        id,
        name,
        port,
        isMain: Boolean(isMain),
        app: "zovite-fraktalu",
      }),
      "utf8",
    );
    socket.send(reply, remote.port, remote.address, () => {});
  });

  socket.on("error", () => {
    /* порт занят или сеть недоступна — не критично */
  });

  socket.bind(DISCOVERY_PORT, "0.0.0.0", () => {
    try {
      socket.setBroadcast(true);
    } catch {
      /* noop */
    }
  });

  return {
    close() {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {
        /* noop */
      }
    },
  };
}

export function discoverPeers({ selfId, timeout = 1600 }) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const found = new Map();
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;
      try {
        socket.close();
      } catch {
        /* noop */
      }
      resolve([...found.values()]);
    };

    socket.on("message", (buffer, remote) => {
      let data;
      try {
        data = JSON.parse(buffer.toString("utf8"));
      } catch {
        return;
      }
      if (!data || data.t !== "info" || !data.id || data.id === selfId) return;
      if (!data.port) return;
      found.set(data.id, {
        id: data.id,
        name: data.name || "Хост",
        url: `http://${remote.address}:${data.port}`,
        isMain: Boolean(data.isMain),
        address: remote.address,
      });
    });

    socket.on("error", finish);
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
      } catch {
        /* noop */
      }
      const request = Buffer.from(JSON.stringify({ t: "discover", id: selfId }), "utf8");
      for (const address of broadcastAddresses()) {
        socket.send(request, DISCOVERY_PORT, address, () => {});
      }
    });

    setTimeout(finish, timeout);
  });
}
