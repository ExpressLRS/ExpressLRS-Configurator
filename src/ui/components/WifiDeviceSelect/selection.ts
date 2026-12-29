import type { MulticastDnsInformation } from '../../gql/generated/types';

type WifiDevice = Pick<MulticastDnsInformation, 'name' | 'ip'> & {
  ambiguous?: boolean;
};

type ListChoice =
  | { type: 'auto' }
  | { type: 'device'; name: string; ip: string }
  | { type: 'default' }
  | null;

export type WifiSelection =
  | ListChoice
  | { type: 'manual'; ip: string; list: ListChoice };

// Resolve once for both the displayed selection and the flash job.
export function resolveWifiSelection(
  selection: WifiSelection,
  devices: readonly WifiDevice[],
  hostInUse = false,
) {
  if (selection?.type === 'manual') {
    const ip = selection.ip.trim();
    return { ip, required: !ip };
  }
  if (selection?.type === 'default') {
    return { ip: '10.0.0.1', required: false };
  }
  if (selection?.type === 'device') {
    const match = devices.find(
      (item) => item.name === selection.name && item.ip === selection.ip,
    );
    // Never substitute another receiver if an explicit choice disappears.
    return { ip: match?.ip, required: !match };
  }

  // The flasher's default hostname is shared by all receivers (or transmitters).
  if (devices.length === 0) {
    return { ip: undefined, required: hostInUse && !selection };
  }
  if (selection?.type === 'auto') {
    return { ip: undefined, required: true };
  }
  if (devices.length === 1 && !devices[0].ambiguous) {
    return { ip: devices[0].ip, required: false };
  }
  return { ip: undefined, required: true };
}
