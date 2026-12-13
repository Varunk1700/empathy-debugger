import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";

/** True only if every address the hostname resolves to is a public unicast IP. */
export async function isPublicHost(hostname) {
  if (!hostname) return false;
  const host = hostname.replace(/^\[|\]$/g, "");
  let addresses;
  try {
    addresses = ipaddr.isValid(host) ? [{ address: host }] : await lookup(host, { all: true });
  } catch {
    return false;
  }
  if (!addresses.length) return false;
  return addresses.every(({ address }) => {
    let ip = ipaddr.parse(address);
    if (ip.kind() === "ipv6" && ip.isIPv4MappedAddress()) ip = ip.toIPv4Address();
    return ip.range() === "unicast";
  });
}

/** Normalises user input to an http(s) URL, or throws an Error with a user-facing message. */
export async function assertPublicUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || "").trim());
  } catch {
    throw Object.assign(new Error("That doesn't look like a valid URL."), { status: 400 });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw Object.assign(new Error("Only http and https URLs are supported."), { status: 400 });
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!ipaddr.isValid(host)) {
    try {
      await lookup(host);
    } catch {
      throw Object.assign(new Error("That site couldn't be found."), { status: 400 });
    }
  }
  if (!(await isPublicHost(url.hostname))) {
    throw Object.assign(new Error("That address isn't a public website."), { status: 400 });
  }
  return url.toString();
}
