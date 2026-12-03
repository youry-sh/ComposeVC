import React, { useCallback, useEffect, useRef, useState } from "react";
import { normalizeUrl } from "../../utils/webEngineUrl";
import { clampZoomFactor, nextDeviceWidth } from "../../utils/webEngineTools";
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Copy,
  Crosshair,
  TerminalSquare,
  ExternalLink,
  Check,
  Trash2,
  Search,
  Bug,
  Camera,
  Eraser,
  Smartphone,
  ZoomIn,
  ZoomOut,
  Maximize,
  AlertCircle,
  Code2,
  MousePointerClick,
} from "lucide-react";
import ChatMonoScroll from "../chat/ui/ChatMonoScroll";
import DevInspectorModal from "../devinspector/DevInspectorModal";
import { fromGuestElement } from "../devinspector/webElementSnapshot";
import { locateTokens } from "../devinspector/elementContext";
import type { DevInspectElement } from "../devinspector/types";
import { WebEngineWorkspace } from "./workspace/web-engine-workspace";
export default WebEngineWorkspace;
