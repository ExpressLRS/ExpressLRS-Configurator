import { resolveWifiSelection } from './selection';

const tx = { name: 'TX16S', ip: '192.168.25.200' };
const rx = { name: 'RP2', ip: '192.168.25.211' };

describe('WiFi device selection', () => {
  it('uses the current target’s only match without a picker click', () => {
    expect(resolveWifiSelection(null, [tx]).ip).toBe(tx.ip);
    expect(resolveWifiSelection(null, [rx])).toEqual({
      ip: rx.ip,
      required: false,
    });
  });

  it('leaves discovery to the flasher when there are no matches', () => {
    expect(resolveWifiSelection(null, [])).toEqual({
      ip: undefined,
      required: false,
    });
  });

  it('requires a choice if another receiver may own the default hostname', () => {
    expect(resolveWifiSelection(null, [], true).required).toBe(true);
    const auto = { type: 'auto' } as const;
    expect(resolveWifiSelection(auto, [], true).required).toBe(false);
    expect(resolveWifiSelection(auto, [rx]).required).toBe(true);
  });

  it('requires a choice when multiple devices match', () => {
    const other = { name: 'RP2-2', ip: '192.168.25.212' };
    expect(resolveWifiSelection(null, [rx, other]).required).toBe(true);
    const choice = { type: 'device', ...rx } as const;
    expect(resolveWifiSelection(choice, [other, rx]).ip).toBe(rx.ip);
    expect(resolveWifiSelection(choice, [other]).required).toBe(true);
  });

  it('requires an explicit choice for a shared target', () => {
    const devices = [{ ...rx, ambiguous: true }];
    expect(resolveWifiSelection(null, devices).required).toBe(true);
    expect(resolveWifiSelection({ type: 'device', ...rx }, devices).ip).toBe(rx.ip);
  });

  it('does not follow a reassigned address or a changed address', () => {
    const choice = { type: 'device', ...rx } as const;
    expect(resolveWifiSelection(choice, [{ ...tx, ip: rx.ip }]).required).toBe(true);
    expect(resolveWifiSelection(choice, [{ ...rx, ip: tx.ip }]).required).toBe(true);
  });

  it('keeps an explicit address independent of discovery', () => {
    const manual = { type: 'manual', ip: '192.168.25.100', list: null } as const;
    expect(resolveWifiSelection(manual, [rx]).ip).toBe(manual.ip);
    expect(resolveWifiSelection({ ...manual, ip: ' ' }, [rx]).required).toBe(true);
    expect(resolveWifiSelection({ type: 'default' }, [rx]).ip).toBe('10.0.0.1');
  });
});
