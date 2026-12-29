import { Box, Tab, Tabs, TextField } from '@mui/material';
import React, { FunctionComponent, useMemo, useState } from 'react';
import { SxProps, Theme } from '@mui/system';
import { useTranslation } from 'react-i18next';
import Omnibox from '../Omnibox';
import { MulticastDnsInformation } from '../../gql/generated/types';
import { WifiSelection } from './selection';

const styles: Record<string, SxProps<Theme>> = {
  root: {
    marginBottom: 2,
  },
  tabs: {
    marginBottom: 2,
  },
  inner: {
    display: 'flex',
    alignItems: 'center',
  },
};

interface WifiDeviceSelectProps {
  selection: WifiSelection;
  wifiDevice: string | undefined;
  required: boolean;
  wifiDevices: MulticastDnsInformation[];
  onChange: (selection: WifiSelection) => void;
}

enum WifiSourceType {
  LIST,
  MANUAL,
}

const WifiDeviceSelect: FunctionComponent<WifiDeviceSelectProps> = (props) => {
  const { selection, wifiDevice, wifiDevices, required, onChange } = props;
  const { t } = useTranslation();

  const wifiSource = selection?.type === 'manual'
    ? WifiSourceType.MANUAL
    : WifiSourceType.LIST;
  const [manualIp, setManualIp] = useState(
    selection?.type === 'manual' ? selection.ip : '',
  );
  const showDefault = selection?.type === 'default' || wifiDevices.length === 0;
  const options = useMemo(() => {
    const result = wifiDevices.map((target) => {
      return {
        label: `${target.name} - ${
          target.deviceName ? target.deviceName : target.target
        } (${target.ip})`,
        value: `device:${target.name}`,
      };
    });

    if (wifiDevices.length === 0) {
      result.push({ label: t('WifiDeviceSelect.Automatic'), value: 'auto' });
    }
    if (showDefault) {
      result.push({
        label: t('WifiDeviceSelect.DefaultWifiIp'),
        value: 'default',
      });
    }

    return result;
  }, [wifiDevices, showDefault, t]);

  let selectedName: string | undefined;
  if (selection?.type === 'default') {
    selectedName = 'default';
  } else if (!required && wifiDevices.length === 0) {
    selectedName = 'auto';
  } else if (wifiDevice && selection?.type !== 'manual') {
    const name = selection?.type === 'device' ? selection.name : wifiDevices[0].name;
    selectedName = `device:${name}`;
  }

  const onDeviceSelectChange = (name: string | null) => {
    const device = wifiDevices.find((item) => `device:${item.name}` === name);
    if (device) {
      onChange({ type: 'device', name: device.name, ip: device.ip });
    } else if (name === 'auto' || name === 'default') {
      onChange({ type: name });
    } else {
      onChange(null);
    }
  };

  const handleWifiSourceChange = (_event: React.SyntheticEvent, value: WifiSourceType) => {
    if (value === WifiSourceType.LIST && selection?.type === 'manual') {
      onChange(selection.list);
    } else if (value === WifiSourceType.MANUAL && selection?.type !== 'manual') {
      onChange({ type: 'manual', ip: manualIp, list: selection });
    }
  };

  return (
    <Box sx={styles.root}>
      <Tabs
        sx={styles.tabs}
        defaultValue={WifiSourceType.LIST}
        value={wifiSource}
        onChange={handleWifiSourceChange}
      >
        <Tab
          label={t('WifiDeviceSelect.WifiDevices')}
          value={WifiSourceType.LIST}
        />
        <Tab
          label={t('WifiDeviceSelect.Manual')}
          value={WifiSourceType.MANUAL}
        />
      </Tabs>
      {wifiSource === WifiSourceType.LIST && (
        <Box sx={styles.inner}>
          <Omnibox
            title={t('WifiDeviceSelect.WifiDeviceSelection')}
            currentValue={options.find((item) => item.value === selectedName) ?? null}
            onChange={onDeviceSelectChange}
            options={options}
          />
        </Box>
      )}

      {selection?.type === 'manual' && (
        <div>
          <TextField
            onChange={(event) => {
              setManualIp(event.target.value);
              onChange({ ...selection, ip: event.target.value });
            }}
            fullWidth
            label={t('WifiDeviceSelect.IPAddress')}
            value={manualIp}
          />
        </div>
      )}
    </Box>
  );
};

export default WifiDeviceSelect;
