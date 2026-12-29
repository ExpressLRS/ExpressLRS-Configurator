import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useSubscription } from '@apollo/client/react';
import {
  DeviceType,
  MulticastDnsEventType,
  MulticastDnsInformation,
  AvailableMulticastDnsDevicesListDocument,
  MulticastDnsMonitorUpdatesDocument,
} from '../gql/generated/types';
import client from '../gql';

/**
 * Map an mDNS-advertised device `type` to the Configurator category it belongs
 * to. Regular ExpressLRS transmitters/receivers advertise 'tx'/'rx'; every
 * other type (backpacks: 'txbp', 'vrx', 'timer', ...) is treated as a Backpack
 * so that newly added backpack types don't silently regress.
 */
export function mdnsTypeToDeviceType(mdnsType: string): DeviceType {
  const normalized = mdnsType?.toUpperCase();
  if (normalized === 'TX' || normalized === 'RX') {
    return DeviceType.ExpressLRS;
  }
  return DeviceType.Backpack;
}

export default function useNetworkDevices() {
  const [networkDevices, setNetworkDevices] = useState<
    Map<string, MulticastDnsInformation>
  >(new Map<string, MulticastDnsInformation>());

  // The initial HTTP snapshot may arrive after a newer subscription event,
  // including a removal. Only seed devices the subscription hasn't touched.
  const updatedDuringQuery = useRef<Set<string> | null>(new Set());
  const { data: initialDevices, loading } = useQuery(AvailableMulticastDnsDevicesListDocument, {
    fetchPolicy: 'network-only',
    client,
  });

  useEffect(() => {
    const updated = updatedDuringQuery.current;
    if (loading || !updated) {
      return;
    }
    updatedDuringQuery.current = null;
    if (initialDevices) {
      setNetworkDevices((devices) => {
        const next = new Map(devices);
        initialDevices.availableMulticastDnsDevicesList.forEach((item) => {
          if (!updated.has(item.name)) {
            next.set(item.name, item);
          }
        });
        return next;
      });
    }
  }, [initialDevices, loading]);

  // Keep notification addresses in sync with the list until the user selects one.
  const [newDeviceNames, setNewDeviceNames] = useState<string[]>([]);

  const removeDeviceFromNewList = useCallback(
    (deviceName: string) => {
      setNewDeviceNames((names) => names.filter((name) => name !== deviceName));
    },
    [],
  );

  useSubscription(MulticastDnsMonitorUpdatesDocument, {
    fetchPolicy: 'network-only',
    client,
    onData: ({ data }) => {
      const update = data.data?.multicastDnsMonitorUpdates;

      if (update) {
        const { name } = update.data;
        updatedDuringQuery.current?.add(name);
        if (update.type === MulticastDnsEventType.DeviceAdded) {
          setNewDeviceNames((names) => names.includes(name) ? names : [...names, name]);
        } else if (update.type === MulticastDnsEventType.DeviceRemoved) {
          removeDeviceFromNewList(name);
        }
        setNetworkDevices((devices) => {
          const next = new Map(devices);
          if (update.type === MulticastDnsEventType.DeviceRemoved) {
            next.delete(name);
          } else {
            next.set(name, update.data);
          }
          return next;
        });
      }
    },
  });

  return {
    networkDevices,
    newNetworkDevices: newDeviceNames.flatMap((name) => networkDevices.get(name) ?? []),
    removeDeviceFromNewList,
  };
}
