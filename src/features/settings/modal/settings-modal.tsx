import React, {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { SettingsBoundary } from "./settings-modal-props";
import { SettingsContent } from "./settings-content";
import type { SettingsModalProps } from "./settings-modal-props";


const SettingsModal: React.FC<SettingsModalProps> = (props) => (
  <SettingsBoundary labels={props.labels}>
    <SettingsContent {...props} />
  </SettingsBoundary>
);
export { SettingsModal };
