import React, { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { getToken } from '../services/apiClient';

export default function ProofImage({ uri, style }) {
  const [source, setSource] = useState(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const value = String(uri || '');
      if (!value) {
        if (alive) setSource(null);
        return;
      }
      if (/^(data:|file:|content:|ph:|blob:|assets-library:)/i.test(value)) {
        if (alive) setSource({ uri: value });
        return;
      }
      const token = await getToken();
      const sep = value.includes('?') ? '&' : '?';
      const withToken = token ? `${value}${sep}access_token=${encodeURIComponent(token)}` : value;
      if (alive) setSource({ uri: withToken, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
    })();
    return () => { alive = false; };
  }, [uri]);
  if (!source) return null;
  return <Image source={source} style={style} resizeMode="cover" />;
}
