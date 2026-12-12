import { useState } from 'react';

export function PersonAvatar({ name, photo, size = 32 }: { name?: string; photo?: string; size?: number }) {
  const [failed, setFailed] = useState('');
  const initials = (name || '').split('@')[0].trim().split(/[\s._-]+/).slice(0, 2)
    .map(part => part[0]).join('').toUpperCase();
  const style = { width: size, height: size };
  if (photo && photo !== failed) return <img src={photo} alt="" style={style}
    className="shrink-0 rounded-full object-cover" referrerPolicy="no-referrer" onError={() => setFailed(photo)} />;
  return <span aria-hidden="true" style={style}
    className="inline-flex shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-800">
    {initials || '•'}
  </span>;
}
