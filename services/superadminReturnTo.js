const INTERNAL_ORIGIN = "https://tlmps.invalid";

function getSafeSuperadminReturnTo(value) {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    !value.startsWith("/superadmin") ||
    value.includes("\\") ||
    /[\r\n]/.test(value)
  ) {
    return null;
  }

  try {
    const destination = new URL(value, INTERNAL_ORIGIN);
    if (destination.origin !== INTERNAL_ORIGIN) return null;
    if (
      destination.pathname !== "/superadmin" &&
      !destination.pathname.startsWith("/superadmin/")
    ) {
      return null;
    }
    if (/^\/superadmin\/(?:login|logout)(?:\/|$)/.test(destination.pathname)) {
      return null;
    }
    return `${destination.pathname}${destination.search}`;
  } catch {
    return null;
  }
}

module.exports = { getSafeSuperadminReturnTo };
