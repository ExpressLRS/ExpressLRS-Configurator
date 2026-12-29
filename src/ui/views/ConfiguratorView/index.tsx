import {
  FunctionComponent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLazyQuery, useMutation } from '@apollo/client/react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  AlertTitle,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Tooltip,
  Typography,
} from '@mui/material';
import SettingsIcon from '@mui/icons-material/Settings';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import TerminalIcon from '@mui/icons-material/Terminal';
import { ContentCopy, NetworkWifi, Save } from '@mui/icons-material';
import { SxProps, Theme } from '@mui/system';
import { useTranslation } from 'react-i18next';
import FirmwareVersionForm from '../../components/FirmwareVersionForm';
import DeviceTargetForm from '../../components/DeviceTargetForm';
import DeviceOptionsForm, {
  cleanUserDefines,
  DeviceOptionsFormData,
} from '../../components/DeviceOptionsForm';
import ShowAlerts from '../../components/ShowAlerts';
import CardTitle from '../../components/CardTitle';
import Logs from '../../components/Logs';
import FlashingStepper from '../../components/FlashingStepper';
import {
  BuildFirmwareErrorType,
  BuildFlashFirmwareInput,
  BuildJobType,
  BuildProgressNotification,
  BuildProgressNotificationType,
  Device,
  DeviceType,
  FirmwareSource,
  FirmwareVersionDataInput,
  FlashingMethod,
  MulticastDnsInformation,
  Target,
  TargetDeviceOptionsQuery,
  UserDefineKey,
  UserDefineKind,
  AvailableFirmwareTargetsDocument,
  BuildFlashFirmwareDocument,
  TargetDeviceOptionsDocument,
} from '../../gql/generated/types';
import Loader from '../../components/Loader';
import LuaDownloadButton from '../../components/LuaDownloadButton';
import {
  IpcRequest,
  OpenFileLocationRequestBody,
  SaveFileRequestBody,
  SaveFileResponseBody,
  UpdateBuildStatusRequestBody,
} from '../../../ipc';
import UserDefinesValidator from './UserDefinesValidator';
import { mdnsTypeToDeviceType } from '../../hooks/useNetworkDevices';
import ApplicationStorage from '../../storage';
import persistDeviceOptions from '../../storage/commands/persistDeviceOptions';
import mergeWithDeviceOptionsFromStorage from '../../storage/commands/mergeWithDeviceOptionsFromStorage';
import UserDefinesAdvisor from '../../components/UserDefinesAdvisor';
import SerialDeviceSelect from '../../components/SerialDeviceSelect';
import WifiDeviceSelect from '../../components/WifiDeviceSelect';
import {
  resolveWifiSelection,
  WifiSelection,
} from '../../components/WifiDeviceSelect/selection';
import WifiDeviceList from '../../components/WifiDeviceList';
import GitRepository from '../../models/GitRepository';
import ShowTimeoutAlerts from '../../components/ShowTimeoutAlerts';
import useAppState from '../../hooks/useAppState';
import AppStatus from '../../models/enum/AppStatus';
import MainLayout from '../../layouts/MainLayout';

const styles: Record<string, SxProps<Theme>> = {
  button: {
    marginRight: 2,
  },
  longBuildDurationWarning: {
    marginBottom: 1,
  },
  buildNotification: {
    marginBottom: 1,
  },
  logsAccordion: {
    boxShadow: 'none',
    backgroundImage: 'none',
    borderBottom: 1,
    borderColor: 'divider',
    '&.Mui-expanded::before': {
      opacity: 1,
    },
  },
  logsSummaryTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
  },
};

export const validateFirmwareVersionData = (
  data: FirmwareVersionDataInput,
): Error[] => {
  const errors: Error[] = [];
  switch (data.source) {
    case FirmwareSource.Local:
      if (!(data.localPath && data.localPath.length > 0)) {
        errors.push(new Error('Local path is empty'));
      }
      break;
    case FirmwareSource.GitCommit:
      if (!(data.gitCommit && data.gitCommit.length > 0)) {
        errors.push(new Error('Git commit hash is empty'));
      }
      break;
    case FirmwareSource.GitBranch:
      if (!(data.gitBranch && data.gitBranch.length > 0)) {
        errors.push(new Error('Git branch is not selected'));
      }
      break;
    case FirmwareSource.GitTag:
      if (!(data.gitTag && data.gitTag.length > 0)) {
        errors.push(new Error('Firmware release is not selected'));
      }
      break;
    case FirmwareSource.GitPullRequest:
      if (
        !(data.gitPullRequest && data.gitPullRequest.headCommitHash.length > 0)
      ) {
        errors.push(new Error('Firmware Pull Request is not selected'));
      }
      break;
    default:
      throw new Error(`unknown firmware data source: ${data.source}`);
  }
  return errors;
};

enum ViewState {
  Configuration = 'CONFIGURATION',
  Compiling = 'https://xkcd.com/303/',
}

interface ConfiguratorViewProps {
  gitRepository: GitRepository;
  selectedDevice: MulticastDnsInformation | null;
  networkDevices: Map<string, MulticastDnsInformation>;
  onDeviceChange: (dnsDevice: MulticastDnsInformation | null) => void;
  deviceType: DeviceType;
  buildProgressNotifications: BuildProgressNotification[];
  resetBuildProgressNotifications: () => void;
  buildLogs: string;
  resetBuildLogs: () => void;
}

const getAbbreviatedDeviceName = (item: Device) => {
  return item.abbreviatedName?.slice(0, 16) ?? item.name?.slice(0, 16);
};

const sharesTarget = (device: Device, dns: MulticastDnsInformation) => {
  const target = dns.target.trim().toUpperCase();
  return target !== '' && (target === device.priorTargetName?.toUpperCase()
    || device.targets.some((t) => t.name.split('_via_')[0].toUpperCase() === target));
};

// Match advertised names first. Several products can share a legacy target.
const matchingDevices = (devices: Device[], dns: MulticastDnsInformation) => {
  const name = dns.deviceName.trim().toUpperCase();
  const product = dns.product.trim().toUpperCase();
  const byName = devices.filter((item) => name !== ''
    && (item.luaName?.trim().toUpperCase() === name
      || getAbbreviatedDeviceName(item).trim().toUpperCase() === name));
  const byProduct = devices.filter((item) => product !== ''
    && item.name.trim().toUpperCase() === product);
  // The same short name can be advertised by different product revisions.
  const both = byName.filter((item) => byProduct.includes(item));
  if (both.length) {
    return both;
  }
  const named = [...byName, ...byProduct];

  // A target alone cannot identify an alias.
  return named.length
    ? named
    : devices.filter((item) => !item.parent && sharesTarget(item, dns));
};

const ConfiguratorView: FunctionComponent<ConfiguratorViewProps> = (props) => {
  const { t } = useTranslation();

  const {
    gitRepository,
    selectedDevice,
    networkDevices,
    onDeviceChange,
    deviceType,
    buildProgressNotifications,
    resetBuildProgressNotifications,
    buildLogs,
    resetBuildLogs,
  } = props;

  const [viewState, setViewState] = useState<ViewState>(
    ViewState.Configuration,
  );

  const { setAppStatus, isExpertModeEnabled } = useAppState();

  const [firmwareVersionData, setFirmwareVersionData]
    = useState<FirmwareVersionDataInput | null>(null);
  const [firmwareVersionErrors, setFirmwareVersionErrors] = useState<Error[]>(
    [],
  );
  const onFirmwareVersionData = useCallback(
    (data: FirmwareVersionDataInput) => {
      setFirmwareVersionErrors([]);
      setFirmwareVersionData(data);
    },
    [],
  );

  const [wifiError, setWifiError] = useState(false);
  const [wifiSelection, setWifiSelection] = useState<WifiSelection>(null);
  const [deviceTarget, setDeviceTarget] = useState<Target | null>(null);
  const [deviceTargetErrors, setDeviceTargetErrors] = useState<Error[]>([]);

  const onDeviceTarget = useCallback(
    (data: Target | null) => {
      setDeviceTargetErrors([]);
      setWifiError(false);
      if (data?.id !== deviceTarget?.id) {
        setWifiSelection(null);
      }
      setDeviceTarget(data);
      // if target was manually changed, set selected device to null
      onDeviceChange(null);
    },
    [onDeviceChange, deviceTarget?.id],
  );

  const [deviceTargets, setDeviceTargets] = useState<Device[] | null>(null);

  const [
    fetchDeviceTargets,
    { loading: loadingTargets, error: targetsResponseError },
  ] = useLazyQuery(AvailableFirmwareTargetsDocument, {
    fetchPolicy: 'network-only',
  });

  const device = useMemo(() => {
    return deviceTargets?.find((d) => {
      return d.targets.find((target) => target.id === deviceTarget?.id);
    });
  }, [deviceTarget, deviceTargets]);

  useEffect(() => {
    if (
      firmwareVersionData === null
      || validateFirmwareVersionData(firmwareVersionData).length > 0
    ) {
      setDeviceTargets(null);
    } else {
      fetchDeviceTargets({
        variables: {
          source: firmwareVersionData.source as FirmwareSource,
          gitBranch: firmwareVersionData.gitBranch!,
          gitTag: firmwareVersionData.gitTag!,
          gitCommit: firmwareVersionData.gitCommit!,
          localPath: firmwareVersionData.localPath!,
          gitPullRequest: firmwareVersionData.gitPullRequest,
          gitRepository: {
            url: gitRepository.url,
            owner: gitRepository.owner,
            repositoryName: gitRepository.repositoryName,
            rawRepoUrl: gitRepository.rawRepoUrl,
            srcFolder: gitRepository.srcFolder,
            hardwareArtifactUrl: gitRepository.hardwareArtifactUrl,
          },
        },
      })
        .then((response) => {
          if (response.data?.availableFirmwareTargets) {
            setDeviceTargets([
              ...response.data.availableFirmwareTargets,
            ] as Device[]);
          } else {
            setDeviceTargets(null);
          }
        })
        .catch((err: unknown) => {
          console.error(
            'failed to fetch device targets for the firmware source',
            err,
          );
        });
    }
  }, [gitRepository, firmwareVersionData, fetchDeviceTargets]);

  const [deviceOptionsFormData, setDeviceOptionsFormData]
    = useState<DeviceOptionsFormData>({
      userDefineOptions: [],
    });

  const handleDeviceOptionsResponse = async (
    deviceOptionsResponse: TargetDeviceOptionsQuery,
  ) => {
    const storage = new ApplicationStorage();
    const deviceName = device?.name || null;
    const userDefineOptions = await mergeWithDeviceOptionsFromStorage(
      storage,
      deviceName,
      {
        ...deviceOptionsFormData,
        userDefineOptions: [...deviceOptionsResponse.targetDeviceOptions],
      },
    );

    // if a network device is selected, merge in its options
    const networkDevice = selectedDevice && networkDevices.get(selectedDevice.name);
    if (networkDevice && networkDevice.ip === selectedDevice?.ip) {
      userDefineOptions.userDefineOptions
        = userDefineOptions.userDefineOptions.map((userDefineOption) => {
          const networkDeviceOption = networkDevice.options.find(
            (item) => item.key === userDefineOption.key,
          );
          if (networkDeviceOption) {
            return {
              ...userDefineOption,
              enabled: networkDeviceOption.enabled,
              value: networkDeviceOption.value,
            };
          }
          return userDefineOption;
        });
    }

    setDeviceOptionsFormData(userDefineOptions);
  };
  const [
    fetchOptions,
    {
      loading: loadingOptions,
      data: deviceOptionsResponse,
      error: deviceOptionsResponseError,
    },
  ] = useLazyQuery(TargetDeviceOptionsDocument, {
    fetchPolicy: 'network-only',
  });

  useEffect(() => {
    if (deviceOptionsResponse) {
      handleDeviceOptionsResponse(deviceOptionsResponse).catch(
        (err: unknown) => {
          console.error('failed to handle device options response', err);
        },
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceOptionsResponse]);

  useEffect(() => {
    if (
      deviceTarget === null
      || firmwareVersionData === null
      || validateFirmwareVersionData(firmwareVersionData).length > 0
    ) {
      setDeviceOptionsFormData({
        userDefineOptions: [],
      });
    } else {
      fetchOptions({
        variables: {
          target: deviceTarget.name,
          source: firmwareVersionData.source as FirmwareSource,
          gitBranch: firmwareVersionData.gitBranch!,
          gitTag: firmwareVersionData.gitTag!,
          gitCommit: firmwareVersionData.gitCommit!,
          localPath: firmwareVersionData.localPath!,
          gitPullRequest: firmwareVersionData.gitPullRequest,
          gitRepository: {
            url: gitRepository.url,
            owner: gitRepository.owner,
            repositoryName: gitRepository.repositoryName,
            rawRepoUrl: gitRepository.rawRepoUrl,
            srcFolder: gitRepository.srcFolder,
            hardwareArtifactUrl: gitRepository.hardwareArtifactUrl,
          },
        },
      });
    }
  }, [deviceTarget, firmwareVersionData, gitRepository, fetchOptions]);

  const onResetToDefaults = () => {
    const handleReset = async () => {
      if (deviceOptionsResponse === undefined || deviceTarget === null) {
        alert(`deviceOptionsResponse is undefined`);
        return;
      }
      const deviceName = device?.name || null;
      if (deviceName) {
        const storage = new ApplicationStorage();
        await storage.removeDeviceOptions(deviceName);

        const userDefineOptions = await mergeWithDeviceOptionsFromStorage(
          storage,
          deviceName,
          {
            ...deviceOptionsFormData,
            userDefineOptions: [...deviceOptionsResponse.targetDeviceOptions],
          },
        );
        setDeviceOptionsFormData(userDefineOptions);
      }
    };
    handleReset().catch((err) => {
      console.error(`failed to reset device options form data: ${err}`);
    });
  };

  const onUserDefines = useCallback(
    (data: DeviceOptionsFormData) => {
      setDeviceOptionsFormData(data);
      if (deviceTarget !== null) {
        const storage = new ApplicationStorage();
        const deviceName = device?.name;
        if (deviceName) {
          persistDeviceOptions(storage, deviceName, data).catch((err) => {
            console.error(`failed to persist user defines: ${err}`);
          });
        }
      }
    },
    [deviceTarget, deviceTargets],
  );

  const [
    buildFlashFirmwareMutation,
    {
      loading: buildInProgress,
      data: response,
      error: buildFlashErrorResponse,
    },
  ] = useMutation(BuildFlashFirmwareDocument);

  useEffect(() => {
    const arg = response?.buildFlashFirmware?.firmwareBinPath;
    if (arg !== undefined && arg !== null && arg?.length > 0) {
      const body: OpenFileLocationRequestBody = {
        path: arg,
      };
      window.electron.ipcRenderer.sendMessage(
        IpcRequest.OpenFileLocation,
        body,
      );
    }
  }, [response]);

  const eraseSupported = useMemo(() => {
    if (!deviceTarget || !device) {
      return false;
    }
    if (deviceTarget.flashingMethod === FlashingMethod.UART) {
      return true;
    }
    if (
      deviceTarget.flashingMethod === FlashingMethod.BetaflightPassthrough
      && device.platform === 'esp8285'
    ) {
      return true;
    }
    if (deviceTarget?.flashingMethod === FlashingMethod.EdgeTxPassthrough) {
      return true;
    }

    return false;
  }, [deviceTarget, device]);

  const isTX = useMemo(() => {
    if (deviceTarget) {
      return deviceTarget.name?.toLocaleLowerCase().indexOf('tx_') > -1;
    }
    return false;
  }, [deviceTarget]);

  const hasLuaScript = useMemo(() => {
    return deviceType === DeviceType.ExpressLRS && isTX;
  }, [deviceType, isTX]);

  /*
    Display Electron.js confirmation dialog if user wants to shutdown the app
    when build is in progress.
   */
  useEffect(() => {
    const body: UpdateBuildStatusRequestBody = {
      buildInProgress,
    };
    window.electron.ipcRenderer.sendMessage(IpcRequest.UpdateBuildStatus, body);
  }, [buildInProgress]);

  const [serialDevice, setSerialDevice] = useState<string | null>(null);
  const onSerialDevice = (newSerialDevice: string | null) => {
    setSerialDevice(newSerialDevice);
  };

  const wifiDevices = useMemo(() => {
    return Array.from(networkDevices.values()).flatMap((item) => {
      if (!device || mdnsTypeToDeviceType(item.type) !== deviceType || !item.ip) {
        return [];
      }

      const matches = matchingDevices(deviceTargets ?? [], item);
      // Legacy firmware may advertise a sibling product on the same target.
      // Keep it available for explicit selection only.
      return matches.includes(device) || sharesTarget(device, item)
        ? [{ ...item, ambiguous: matches.length !== 1 || matches[0] !== device }]
        : [];
    });
  }, [networkDevices, deviceType, deviceTargets, device]);
  const hostInUse = deviceType === DeviceType.ExpressLRS
    && Array.from(networkDevices.values()).some(
      (item) => item.type.toLowerCase() === (isTX ? 'tx' : 'rx'),
    );
  const wifi = resolveWifiSelection(wifiSelection, wifiDevices, hostInUse);

  const [logsExpanded, setLogsExpanded] = useState(isExpertModeEnabled);
  const hasErrorInSession
    = buildProgressNotifications.some(
      (n) => n.type === BuildProgressNotificationType.Error,
    ) || (response?.buildFlashFirmware?.success === false);
  // Logs are always shown in expert mode (#785); otherwise only once a build
  // reported an error. Either event expands the panel, the user can still fold it.
  const showLogs = hasErrorInSession || isExpertModeEnabled;
  useEffect(() => {
    if (hasErrorInSession || isExpertModeEnabled) {
      setLogsExpanded(true);
    }
  }, [hasErrorInSession, isExpertModeEnabled]);

  const [erase, setErase] = useState<boolean>(false);
  const [forceFlash, setForceFlash] = useState<boolean>(false);

  const [serialPortRequired, setSerialPortRequired] = useState<boolean>(false);
  const [wifiDeviceRequired, setWifiDeviceRequired] = useState<boolean>(false);

  useEffect(() => {
    if (
      deviceTarget
      && (deviceTarget.flashingMethod === FlashingMethod.BetaflightPassthrough
        || deviceTarget.flashingMethod === FlashingMethod.UART
        || deviceTarget.flashingMethod === FlashingMethod.EdgeTxPassthrough
        || deviceTarget.flashingMethod === FlashingMethod.Passthrough)
    ) {
      setSerialPortRequired(true);
    } else {
      setSerialPortRequired(false);
    }

    if (deviceTarget && deviceTarget.flashingMethod === FlashingMethod.WIFI) {
      setWifiDeviceRequired(true);
    } else {
      setWifiDeviceRequired(false);
    }
  }, [deviceTarget, deviceTarget, deviceTargets]);

  const [deviceOptionsValidationErrors, setDeviceOptionsValidationErrors]
    = useState<Error[] | null>(null);

  const reset = () => {
    resetBuildLogs();
    setFirmwareVersionErrors([]);
    setDeviceTargetErrors([]);
    setWifiError(false);
    setDeviceOptionsValidationErrors([]);

    resetBuildProgressNotifications();
  };

  const onBack = () => {
    reset();
    setViewState(ViewState.Configuration);
    setAppStatus(AppStatus.Interactive);
  };

  const [currentJobType, setCurrentJobType] = useState<BuildJobType>(
    BuildJobType.Build,
  );
  const sendJob = (type: BuildJobType, force: boolean) => {
    reset();
    setCurrentJobType(type);

    // Validate firmware source
    if (firmwareVersionData === null) {
      setFirmwareVersionErrors([new Error('Please select firmware source')]);
      return;
    }
    const sourceErrors = validateFirmwareVersionData(firmwareVersionData);
    if (sourceErrors.length > 0) {
      setFirmwareVersionErrors(sourceErrors);
      return;
    }

    // Validate device target
    if (deviceTarget === null) {
      setDeviceTargetErrors([new Error('Please select a device target')]);
      return;
    }

    // Validate device options
    if (deviceOptionsFormData === null) {
      setDeviceTargetErrors([
        new Error('Please configure your device options'),
      ]);
      return;
    }

    const errs = new UserDefinesValidator().validate(
      deviceOptionsFormData.userDefineOptions,
    );
    if (errs.length > 0) {
      setDeviceOptionsValidationErrors(errs);
      return;
    }

    let uploadPort: string | undefined;

    if (serialPortRequired && serialDevice != null) {
      uploadPort = serialDevice;
    } else if (wifiDeviceRequired) {
      if (type === BuildJobType.Flash) {
        // A retry must not pick a new device while the picker is hidden.
        const newDevice = viewState === ViewState.Compiling && !wifiSelection && wifi.ip;
        if (wifi.required || newDevice) {
          setViewState(ViewState.Configuration);
          setAppStatus(AppStatus.Interactive);
          setWifiError(true);
          return;
        }
      }
      if (!wifiSelection && wifi.ip) {
        const { name, ip } = wifiDevices[0];
        setWifiSelection({ type: 'device', name, ip });
      }
      uploadPort = wifi.ip;
    }

    const userDefines = cleanUserDefines(
      deviceOptionsFormData.userDefineOptions,
    );

    // remember the binding phrase that is actually used for a build
    const bindingPhrase = userDefines.find(
      (userDefine) =>
        userDefine.key === UserDefineKey.BINDING_PHRASE && userDefine.enabled,
    )?.value;
    if (bindingPhrase) {
      const storage = new ApplicationStorage();
      storage.addBindingPhraseToHistory(bindingPhrase);
    }

    if (device?.parent && device?.name) {
      const deviceName = getAbbreviatedDeviceName(device);
      // add the user define for the device name
      userDefines.push({
        key: UserDefineKey.DEVICE_NAME,
        value: deviceName,
        enabled: true,
        enumValues: null,
        type: UserDefineKind.Text,
      });
    }

    const input: BuildFlashFirmwareInput = {
      type,
      firmware: firmwareVersionData,
      target: deviceTarget.name,
      flashingMethod: deviceTarget.flashingMethod,
      userDefines,
      serialDevice: uploadPort,
      erase,
      forceFlash: force,
    };
    buildFlashFirmwareMutation({
      variables: {
        input,
        gitRepository: {
          url: gitRepository.url,
          owner: gitRepository.owner,
          repositoryName: gitRepository.repositoryName,
          rawRepoUrl: gitRepository.rawRepoUrl,
          srcFolder: gitRepository.srcFolder,
          hardwareArtifactUrl: gitRepository.hardwareArtifactUrl,
        },
      },
    });
    setViewState(ViewState.Compiling);
    setAppStatus(AppStatus.Busy);
  };

  useEffect(() => {
    if (
      !buildInProgress
      && response?.buildFlashFirmware?.success !== undefined
    ) {
      window.scrollTo(0, document.body.scrollHeight);
    }
  }, [buildInProgress, response]);

  const onBuild = () => sendJob(BuildJobType.Build, false);
  const onFlash = () => {
    sendJob(BuildJobType.Flash, forceFlash);
  };

  const onForceFlash = () => sendJob(BuildJobType.Flash, true);

  const deviceTargetRef = useRef<HTMLDivElement | null>(null);
  const deviceOptionsRef = useRef<HTMLDivElement | null>(null);

  const [deviceSelectErrorDialogOpen, setDeviceSelectErrorDialogOpen]
    = useState<boolean>(false);

  const handleSelectedDeviceChange = useCallback(
    (dnsDevice: MulticastDnsInformation) => {
      // ignore devices that belong to the other configurator category.
      // selecting such a device navigates to its own view (see onDeviceChange
      // in App.tsx) where it is matched correctly, so trying to match it here
      // would be a false "could not be selected" failure.
      if (mdnsTypeToDeviceType(dnsDevice.type) !== deviceType) {
        return;
      }

      // the device list may still be loading (e.g. on the first visit to the
      // backpack menu the targets are fetched by checking out the git repo).
      // defer matching until it is available so we don't show a false
      // "could not be selected" error; the effect below re-runs this once
      // deviceTargets is populated.
      if (!deviceTargets || deviceTargets.length === 0) {
        return;
      }

      const dnsDeviceTarget = dnsDevice.target.trim().toUpperCase();
      const deviceMatches = matchingDevices(deviceTargets, dnsDevice);

      // if no device is found that matches the target
      if (deviceMatches.length === 0) {
        console.error(
          `no device matches found for target ${dnsDeviceTarget}!`,
        );
        setDeviceSelectErrorDialogOpen(true);
        return;
      }

      // if multiple device matches are found, then don't select any of them
      // we do not know which one is correct and do not want to pick the wrong device.
      if (deviceMatches.length > 1) {
        console.error(
          `multiple device matches found for target ${dnsDeviceTarget}!`,
        );
        setDeviceSelectErrorDialogOpen(true);
        return;
      }

      const deviceMatch = deviceMatches[0];

      const dTarget
        = deviceMatch?.targets.find((target) => {
          return target.flashingMethod === FlashingMethod.WIFI;
        })
        || deviceMatch?.targets[0]
        || null;

      if (dTarget !== deviceTarget) {
        setDeviceTarget(dTarget);
        deviceTargetRef?.current?.scrollIntoView({ behavior: 'smooth' });
      }

      setWifiError(false);
      setWifiSelection({ type: 'device', name: dnsDevice.name, ip: dnsDevice.ip });
    },
    [deviceTarget, deviceTargets, deviceType],
  );

  useEffect(() => {
    // Keep the address from the click, even when a catalog reload finishes later.
    if (selectedDevice) {
      handleSelectedDeviceChange(selectedDevice);
    }
  }, [selectedDevice, handleSelectedDeviceChange]);

  const handleDeviceSelectErrorDialogClose = useCallback(() => {
    setDeviceSelectErrorDialogOpen(false);
  }, []);

  const saveBuildLogToFile = useCallback(async () => {
    const saveFileRequestBody: SaveFileRequestBody = {
      data: buildLogs,
      defaultPath: `ExpressLRSBuildLog_${new Date()
        .toISOString()
        .replace(/[^0-9]/gi, '')}.txt`,
    };

    const result: SaveFileResponseBody
      = await window.electron.ipcRenderer.invoke(
        IpcRequest.SaveFile,
        saveFileRequestBody,
      );

    if (result.success) {
      const openFileLocationRequestBody: OpenFileLocationRequestBody = {
        path: result.path,
      };
      window.electron.ipcRenderer.sendMessage(
        IpcRequest.OpenFileLocation,
        openFileLocationRequestBody,
      );
    }
  }, [buildLogs]);

  return (
    <MainLayout>
      {viewState === ViewState.Configuration && (
        <>
          <Card>
            <CardTitle
              icon={<SettingsIcon />}
              title={t('ConfiguratorView.FirmwareVersion')}
            />
            <Divider />
            <CardContent>
              <FirmwareVersionForm
                onChange={onFirmwareVersionData}
                data={firmwareVersionData}
                gitRepository={gitRepository}
              />
              <ShowAlerts severity="error" messages={firmwareVersionErrors} />
            </CardContent>
            <Divider />

            <CardTitle
              icon={<SettingsIcon />}
              title={t('ConfiguratorView.Target')}
            />
            <Divider />
            <CardContent ref={deviceTargetRef}>
              {firmwareVersionData === null
                || (validateFirmwareVersionData(firmwareVersionData).length
                  > 0 && (
                  <Alert severity="info">
                    <AlertTitle>{t('ConfiguratorView.Notice')}</AlertTitle>
                    {t('ConfiguratorView.SelectFirmwareVersionFirst')}
                  </Alert>
                ))}
              {!loadingTargets && !targetsResponseError && (
                <DeviceTargetForm
                  currentTarget={deviceTarget}
                  onChange={onDeviceTarget}
                  deviceTargets={deviceTargets}
                />
              )}
              <Loader loading={loadingTargets} />
              {!loadingTargets && (
                <LuaDownloadButton
                  hasLuaScript={hasLuaScript}
                  firmwareVersionData={firmwareVersionData}
                  showErrors
                />
              )}
              <ShowAlerts severity="error" messages={targetsResponseError} />
              <ShowAlerts severity="error" messages={deviceTargetErrors} />
            </CardContent>
            <Divider />

            <CardTitle
              icon={<SettingsIcon />}
              title={(
                <div ref={deviceOptionsRef}>
                  {t('ConfiguratorView.DeviceOptions')}
                  {' '}
                  {deviceTarget !== null && !loadingOptions && (
                    <Tooltip
                      placement="top"
                      arrow
                      title={<div>{t('ConfiguratorView.ResetDevice')}</div>}
                    >
                      <Button onClick={onResetToDefaults} size="small">
                        {t('ConfiguratorView.Reset')}
                      </Button>
                    </Tooltip>
                  )}
                </div>
              )}
            />
            <Divider />
            <CardContent>
              {!loadingOptions && (
                <DeviceOptionsForm
                  target={deviceTarget?.name ?? null}
                  deviceOptions={deviceOptionsFormData}
                  onChange={onUserDefines}
                />
              )}
              {(firmwareVersionData === null
                || validateFirmwareVersionData(firmwareVersionData).length > 0
                || deviceTarget === null) && (
                <Alert severity="info">
                  <AlertTitle>{t('ConfiguratorView.Notice')}</AlertTitle>
                  {t('ConfiguratorView.SelectFirmwareVersionFirst')}
                </Alert>
              )}
              <ShowAlerts
                severity="error"
                messages={deviceOptionsResponseError}
              />
              <ShowAlerts
                severity="error"
                messages={deviceOptionsValidationErrors}
              />
              <Loader loading={loadingOptions} />
            </CardContent>
            <Divider />

            <CardTitle
              icon={<SettingsIcon />}
              title={t('ConfiguratorView.Actions')}
            />
            <Divider />
            <CardContent>
              <UserDefinesAdvisor
                deviceOptionsFormData={deviceOptionsFormData}
              />

              <div>
                {serialPortRequired && (
                  <SerialDeviceSelect
                    serialDevice={serialDevice}
                    onChange={onSerialDevice}
                  />
                )}
                {wifiDeviceRequired && (
                  <WifiDeviceSelect
                    key={deviceTarget?.id}
                    selection={wifiSelection}
                    wifiDevice={wifi.ip}
                    required={wifi.required}
                    wifiDevices={wifiDevices}
                    onChange={(choice) => {
                      setWifiError(false);
                      if (choice?.type !== 'device' || choice.name !== selectedDevice?.name
                        || choice.ip !== selectedDevice.ip) {
                        onDeviceChange(null);
                      }
                      setWifiSelection(choice);
                    }}
                  />
                )}
                <ShowAlerts
                  severity="error"
                  messages={wifiError ? t('WifiDeviceSelect.SelectionRequired') : null}
                />
                <Typography variant="h6" sx={styles.categoryTitle}>
                  {t('ConfiguratorView.FlashingOptions')}
                </Typography>
                <List>
                  {eraseSupported && (
                    <ListItemButton
                      dense
                      selected={erase}
                      onClick={() => {
                        setErase(!erase);
                      }}
                    >
                      <ListItemIcon sx={styles.icon}>
                        <Checkbox
                          edge="start"
                          checked={erase}
                          tabIndex={-1}
                          disableRipple
                        />
                      </ListItemIcon>
                      <ListItemText>
                        {t('ConfiguratorView.EraseBeforeFlash')}
                      </ListItemText>
                    </ListItemButton>
                  )}
                  <ListItemButton
                    dense
                    selected={forceFlash}
                    onClick={() => {
                      setForceFlash(!forceFlash);
                    }}
                  >
                    <ListItemIcon sx={styles.icon}>
                      <Checkbox
                        edge="start"
                        checked={forceFlash}
                        tabIndex={-1}
                        disableRipple
                      />
                    </ListItemIcon>
                    <ListItemText>
                      {t('ConfiguratorView.ForceFlash')}
                    </ListItemText>
                  </ListItemButton>
                </List>
                {deviceTarget?.flashingMethod !== FlashingMethod.UART
                  && deviceTarget?.flashingMethod !== FlashingMethod.Passthrough
                  && deviceTarget?.flashingMethod
                  !== FlashingMethod.EdgeTxPassthrough
                  && deviceTarget?.flashingMethod !== FlashingMethod.DFU
                  && deviceTarget?.flashingMethod !== FlashingMethod.STLink
                  && deviceTarget?.flashingMethod
                  !== FlashingMethod.BetaflightPassthrough && (
                  <Button
                    sx={styles.button}
                    size="large"
                    variant="contained"
                    onClick={onBuild}
                  >
                    {t('ConfiguratorView.Build')}
                  </Button>
                )}
                {deviceTarget?.flashingMethod !== FlashingMethod.Stock_BL
                  && deviceTarget?.flashingMethod !== FlashingMethod.Zip && (
                  <Button
                    sx={styles.button}
                    size="large"
                    variant="contained"
                    onClick={onFlash}
                  >
                    {t('ConfiguratorView.Flash')}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          <Card>
            {networkDevices.size > 0 && (
              <Box>
                <Divider />
                <CardTitle
                  icon={<NetworkWifi />}
                  title={t('ConfiguratorView.NetworkDevices')}
                />
                <Divider />
                <CardContent>
                  <div>
                    <WifiDeviceList
                      wifiDevices={Array.from(networkDevices.values())}
                      onChange={onDeviceChange}
                    />
                  </div>
                </CardContent>
              </Box>
            )}
          </Card>
          <Dialog
            open={deviceSelectErrorDialogOpen}
            onClose={handleDeviceSelectErrorDialogClose}
            aria-labelledby="alert-dialog-title"
            aria-describedby="alert-dialog-description"
          >
            <DialogTitle id="alert-dialog-title">
              {t('ConfiguratorView.DeviceSelectError')}
            </DialogTitle>
            <DialogContent>
              <DialogContentText id="alert-dialog-description">
                {t('ConfiguratorView.DeviceCouldNotBeAutomaticallySelected')}
              </DialogContentText>
            </DialogContent>
            <DialogActions>
              <Button onClick={handleDeviceSelectErrorDialogClose}>
                {t('ConfiguratorView.Close')}
              </Button>
            </DialogActions>
          </Dialog>
        </>
      )}

      {viewState === ViewState.Compiling && (
        <Card>
          <CardTitle
            icon={<SettingsIcon />}
            title={t('ConfiguratorView.Build')}
          />
          <Divider />
          <CardContent>
            <FlashingStepper
              notifications={buildProgressNotifications}
              jobType={currentJobType}
              flashingMethod={deviceTarget?.flashingMethod}
              hasLuaScript={hasLuaScript}
              response={response?.buildFlashFirmware}
            />

            <ShowAlerts severity="error" messages={buildFlashErrorResponse} />
          </CardContent>

          {showLogs && (
            <Accordion
              expanded={logsExpanded}
              onChange={(_, isExpanded) => setLogsExpanded(isExpanded)}
              disableGutters
              elevation={0}
              square
              sx={styles.logsAccordion}
            >
              <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                <Box
                  display="flex"
                  justifyContent="space-between"
                  alignItems="center"
                  width="100%"
                >
                  <Box sx={styles.logsSummaryTitle}>
                    <TerminalIcon fontSize="small" />
                    <Typography>{t('ConfiguratorView.Logs')}</Typography>
                  </Box>
                  <Box onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      aria-label={t('ConfiguratorView.CopyLogToClipboard')}
                      title={t('ConfiguratorView.CopyLogToClipboard')}
                      onClick={async () => {
                        await navigator.clipboard.writeText(buildLogs);
                      }}
                    >
                      <ContentCopy />
                    </IconButton>
                    <IconButton
                      aria-label={t('ConfiguratorView.SaveLogToFile')}
                      title={t('ConfiguratorView.SaveLogToFile')}
                      onClick={saveBuildLogToFile}
                    >
                      <Save />
                    </IconButton>
                  </Box>
                </Box>
              </AccordionSummary>
              <AccordionDetails>
                <Box sx={styles.longBuildDurationWarning}>
                  <ShowTimeoutAlerts
                    severity="warning"
                    messages={t('ConfiguratorView.BuildsTakeMinutesFirstTime')}
                    active={buildInProgress}
                    timeout={60 * 1000}
                  />
                </Box>
                <Logs data={buildLogs} />
              </AccordionDetails>
            </Accordion>
          )}
          {!buildInProgress && (
            <>
              <CardTitle
                icon={<SettingsIcon />}
                title={t('ConfiguratorView.Actions')}
              />
              <Divider />
              <CardContent>
                <Button
                  sx={styles.button}
                  color="primary"
                  size="large"
                  variant="contained"
                  onClick={onBack}
                >
                  {t('ConfiguratorView.Back')}
                </Button>

                {response?.buildFlashFirmware.success && (
                  <Button
                    sx={styles.button}
                    color="primary"
                    size="large"
                    variant="contained"
                    onClick={onFlash}
                  >
                    {t('ConfiguratorView.FlashAnother')}
                  </Button>
                )}

                {!response?.buildFlashFirmware.success && (
                  <Button
                    sx={styles.button}
                    size="large"
                    variant="contained"
                    onClick={() => {
                      sendJob(currentJobType, forceFlash);
                    }}
                  >
                    {t('ConfiguratorView.Retry')}
                  </Button>
                )}

                {!response?.buildFlashFirmware.success
                  && response?.buildFlashFirmware.errorType
                  === BuildFirmwareErrorType.TargetMismatch && (
                  <Button
                    sx={styles.button}
                    size="large"
                    variant="contained"
                    onClick={onForceFlash}
                  >
                    {t('ConfiguratorView.ForceFlash')}
                  </Button>
                )}

                {response?.buildFlashFirmware.success && (
                  <LuaDownloadButton
                    hasLuaScript={hasLuaScript}
                    firmwareVersionData={firmwareVersionData}
                  />
                )}
              </CardContent>
            </>
          )}
        </Card>
      )}
    </MainLayout>
  );
};

export default ConfiguratorView;
