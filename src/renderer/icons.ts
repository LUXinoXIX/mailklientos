// Všetky ikony na jednom mieste: ak by niektorý názov v nainštalovanej verzii
// @fluentui/react-icons chýbal, opravuje sa len tu.
export {
  Important16Regular as ImportantIcon,
  ArrowDown16Regular as LowPriorityIcon,
  Warning16Regular as WarningSmallIcon,
  Attach12Regular as AttachTinyIcon,
  Attach16Filled as AttachBadgeIcon,
  Eye16Regular as PreviewSmallIcon,
  ArrowDownload16Regular as SaveSmallIcon,
  Open16Regular as OpenSmallIcon,
  ChevronDown16Regular as ChevronDownIcon,
  Calendar16Regular as CalendarSmallIcon,
  CheckmarkCircle16Regular as TasksSmallIcon,
  Mail24Filled as AppMailIcon,
  Flag16Regular as FlagSmallIcon,
  Pin16Regular as PinOutlineSmallIcon,
  Delete16Regular as DeleteSmallIcon,
  Mail16Regular as UnreadSmallIcon,
  MailRead16Regular as ReadSmallIcon,
  DocumentPdf24Regular as PdfIcon,
  Save24Regular as SaveIcon,
  DocumentArrowDown24Regular as EmlIcon,
  MoreHorizontal24Regular as MoreIcon,
  ArrowSort20Regular as SortIcon,
  ArrowUp24Regular as PrevIcon,
  ArrowDown24Regular as NextIcon,
  Print24Regular as PrintIcon,
  WindowNew24Regular as NewWindowIcon,
  WindowNew16Regular as NewWindowSmallIcon,
  MailArrowDoubleBack24Regular as SendReceiveIcon,
  Info24Regular as InfoIcon,
  ArrowRepeatAll24Regular as LoopIcon,
  Sparkle24Regular as CopilotIcon,
  Board24Regular as PlannerIcon,
  Home24Regular as HomeIcon,
  Globe24Regular as WebmailIcon,
  Notebook24Regular as OneNoteIcon,
  Organization24Regular as SharePointIcon,
  Form24Regular as FormsIcon,
  Server24Regular as ServerIcon,
  LockClosed24Regular as LockIcon,
  LockClosed16Regular as LockSmallIcon,
  DocumentArrowRight24Regular as FileIcon,
  ShieldCheckmark16Regular as VerifiedIcon,
  Warning16Regular as WarnIcon,
  DocumentText24Regular as TemplateIcon,
  Pin24Regular as PinIcon,
  Pin16Filled as PinSmallIcon,
  Tag24Regular as TagIcon,
  Clock24Regular as SnoozeIcon,
  Flash24Regular as QuickStepIcon,
  Filter24Regular as RulesIcon,
  Search16Regular as SearchSmallIcon,
  Chat24Regular as ConversationIcon,
  Mail24Regular as MailIcon,
  Calendar24Regular as CalendarIcon,
  CheckmarkCircle24Regular as TasksIcon,
  Person24Regular as ContactsIcon,
  People24Regular as TeamsIcon,
  Cloud24Regular as CloudIcon,
  Document24Regular as WordIcon,
  Table24Regular as ExcelIcon,
  SlideLayout24Regular as PowerPointIcon,
  Compose24Regular as ComposeIcon,
  Delete24Regular as DeleteIcon,
  Archive24Regular as ArchiveIcon,
  FolderArrowRight24Regular as MoveIcon,
  MailRead24Regular as MarkReadIcon,
  MailUnread24Regular as MarkUnreadIcon,
  Flag24Regular as FlagIcon,
  ArrowSync24Regular as SyncIcon,
  PanelRight24Regular as PanelIcon,
  Settings24Regular as SettingsIcon,
  Add24Regular as AddIcon,
  ArrowClockwise20Regular as ReloadIcon,
  Open20Regular as OpenOutsideIcon,
  Dismiss12Regular as CloseSmallIcon,
  Edit16Regular as EditSmallIcon,
  Globe20Regular as GlobeIcon,
  Apps20Regular as AppsIcon,
  Folder20Regular as FolderIcon,
  Mail20Regular as InboxIcon,
  Send20Regular as SentIcon,
  Delete20Regular as TrashIcon,
  Attach20Regular as AttachIcon,
  Flag16Filled as FlagFilledIcon,
  MailInbox24Regular as AllInboxIcon,
  Signature24Regular as SignatureIcon,
  TextBulletListLtr20Regular as BulletsIcon,
  TextNumberListLtr20Regular as NumberingIcon,
  TextIndentDecreaseLtr20Regular as OutdentIcon,
  TextIndentIncreaseLtr20Regular as IndentIcon,
  TextAlignLeft20Regular as AlignLeftIcon,
  TextAlignCenter20Regular as AlignCenterIcon,
  TextAlignRight20Regular as AlignRightIcon,
} from '@fluentui/react-icons';

// Smerové ikony sa v zrkadlovom rozložení (hebrejčina, arabčina) otočia – trieda rtl-flip, CSS [dir='rtl'] .rtl-flip
import { createElement } from 'react';
import type { FluentIcon } from '@fluentui/react-icons';
import {
  ChevronLeft16Regular,
  ChevronRight16Regular,
  ArrowReply24Regular,
  ArrowReplyAll24Regular,
  ArrowForward24Regular,
  ArrowReply16Filled,
  ArrowForward16Filled,
  ArrowLeft20Regular,
  ArrowUndo20Regular,
  ArrowRedo20Regular,
} from '@fluentui/react-icons';
const flip = (C: FluentIcon): FluentIcon => {
  const F = ((p: Parameters<FluentIcon>[0]) => createElement(C, { ...p, className: [p.className, 'rtl-flip'].filter(Boolean).join(' ') })) as FluentIcon;
  F.displayName = C.displayName;
  return F;
};
export const ChevronLeftSmallIcon = flip(ChevronLeft16Regular);
export const ChevronRightSmallIcon = flip(ChevronRight16Regular);
export const ReplyIcon = flip(ArrowReply24Regular);
export const ReplyAllIcon = flip(ArrowReplyAll24Regular);
export const ForwardIcon = flip(ArrowForward24Regular);
export const ReplyTinyIcon = flip(ArrowReply16Filled);
export const ForwardTinyIcon = flip(ArrowForward16Filled);
export const BackIcon = flip(ArrowLeft20Regular);
export const UndoIcon = flip(ArrowUndo20Regular);
export const RedoIcon = flip(ArrowRedo20Regular);
