/** Parses SSE at ordered line boundaries; comments and incomplete frames never move the cursor. */
export function createFeedDecoder(
  onFrame: (event: string, id: string, data: string) => void,
) {
  let buffer = '';
  let event = '';
  let id = '';
  let fields: string[] = [];
  let size = 0;
  return (chunk: string) => {
    buffer += chunk;
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const row = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      size += row.length;
      if (size > 256 * 1024) throw new Error('FEED_FRAME_TOO_BIG');
      if (!row) {
        if (fields.length) onFrame(event || 'message', id, fields.join('\n'));
        event = '';
        id = '';
        fields = [];
        size = 0;
      } else if (!row.startsWith(':')) {
        const split = row.indexOf(':');
        const key = split >= 0 ? row.slice(0, split) : row;
        const value = split >= 0 ? row.slice(split + 1).replace(/^ /, '') : '';
        if (key === 'event') event = value;
        if (key === 'id' && !value.includes('\0')) id = value;
        if (key === 'data') fields.push(value);
      }
      newline = buffer.indexOf('\n');
    }
    if (buffer.length > 256 * 1024) throw new Error('FEED_FRAME_TOO_BIG');
  };
}
