const roomIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

export function parseFriendRoomInput(input: string): string | null {
  const value = input.trim();
  if (roomIdPattern.test(value)) return value;
  try {
    const url = new URL(value, window.location.origin);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    const invitePath = /^\/invite\/([^/]+)\/?$/.exec(url.pathname);
    const roomId = invitePath ? decodeURIComponent(invitePath[1]!) : url.pathname === "/" ? url.searchParams.get("roomId") : null;
    return roomId && roomIdPattern.test(roomId) ? roomId : null;
  } catch {
    return null;
  }
}
