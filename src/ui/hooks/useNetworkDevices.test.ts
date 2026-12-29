/** @jest-environment jsdom */
import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client';
import { MockSubscriptionLink } from '@apollo/client/testing';
import { renderHook, waitFor } from '@testing-library/react';
import { MulticastDnsEventType, MulticastDnsInformation } from '../gql/generated/types';
import useNetworkDevices from './useNetworkDevices';

// Deliver the initial list and the live updates independently.
const list = new MockSubscriptionLink();
const updates = new MockSubscriptionLink();
const mockClient = new ApolloClient({
  cache: new InMemoryCache(),
  link: ApolloLink.split((op) => op.operationType === 'subscription', updates, list),
});
jest.mock('../gql', () => ({
  __esModule: true,
  get default() {
    return mockClient;
  },
}));

it('keeps newer addresses and removals when the initial WiFi list arrives late', async () => {
  const rx: MulticastDnsInformation = {
    name: 'RP2', ip: '192.168.25.200', port: 80, dns: 'rp2', type: 'rx',
    vendor: 'RadioMaster', target: 'RP2', deviceName: 'RP2', product: 'RP2',
    version: '3.5.2', options: [],
  };
  const moved = { ...rx, ip: '192.168.25.211' };
  const removed = { ...rx, name: 'RP2-2', ip: '192.168.25.212' };
  const other = { ...rx, name: 'RP2-3', ip: '192.168.25.213' };
  const { result } = renderHook(useNetworkDevices);
  const notify = (type: MulticastDnsEventType, data: MulticastDnsInformation) => {
    updates.simulateResult({ result: { data: { multicastDnsMonitorUpdates: { type, data } } } });
  };
  notify(MulticastDnsEventType.DeviceAdded, rx);
  notify(MulticastDnsEventType.DeviceRemoved, removed);
  notify(MulticastDnsEventType.DeviceUpdated, moved);
  await waitFor(() => expect(result.current.networkDevices.get(rx.name)?.ip).toBe(moved.ip));

  list.simulateResult({
    result: { data: { availableMulticastDnsDevicesList: [rx, removed, other] } },
  }, true);
  await waitFor(() => expect(result.current.networkDevices.has(other.name)).toBe(true));
  expect(result.current.networkDevices.get(rx.name)?.ip).toBe(moved.ip);
  expect(result.current.networkDevices.has(removed.name)).toBe(false);
  expect(result.current.newNetworkDevices.map((item) => item.ip)).toEqual([moved.ip]);
});
