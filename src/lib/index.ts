export { scanFromCamera, scanFromImage } from "./barcode/scanner";
export type {
  BarcodeResult,
  ScanOptions,
  ScanStatus,
  ScanError,
} from "./barcode/types";

export { checkEligibility, getSeedDatabase, getSampleDatabase, isCoveredMaterial, isCoveredSize, findRegistryEntry, BCRS_MIN_ML, BCRS_MAX_ML, MARK_MANDATORY_FROM } from "./eligibility/matcher";
export { syncEligibilityRegistry, validateRegistry, inspectRegistry, installImportedRegistry, isSeedRegistry, REGISTRY_URL } from "./eligibility/sync";
export type { RegistryStatus, RegistrySyncResult, RegistryInspection } from "./eligibility/sync";
export { parseRegistryFile } from "./eligibility/import";
export {
  ELIGIBILITY_CODES,
  eligibilityReasonMessage,
  reasonKey,
  reasonParams,
  materialKey,
  volumeRange,
} from "./eligibility/copy";
export type { Translate } from "./eligibility/copy";
export type {
  RegistryImportOutcome,
  RegistryImportSuccess,
  RegistryImportFailure,
  RegistryImportErrorCode,
} from "./eligibility/import";
export { normaliseBarcode, gtinCheckDigitValid, canonicalGtin14 } from "./barcode/gtin";
export type { NormalisedBarcode } from "./barcode/gtin";
export type {
  DepositMarkEntry,
  EligibilityCode,
  EligibilityDatabase,
  EligibilityResult,
  EligibilityVerdict,
  Material,
} from "./eligibility/types";

export {
  initClassifier,
  classifyPackaging,
  computeEmbedding,
  videoToCanvas,
  fileToImage,
  subscribeClassifier,
  getClassifierState,
} from "./classifier/packaging-classifier";
export type {
  PackagingCategory,
  ClassificationResult,
  ClassifierState,
  ReferenceEmbedding,
} from "./classifier/types";

export { detectDepositMark } from "./deposit-mark/detector";
export type {
  DepositMarkDetection,
  DepositMarkSpec,
} from "./deposit-mark/types";
export { BCRS_DEPOSIT_MARK_SPEC } from "./deposit-mark/types";

export { submitReport, shareReport, getReportsForRvm, getRvmReportSummary, syncReportsFromApi, clearReports } from "./reports/service";
export { isReportUploadEnabled, setReportUploadEnabled } from "./reports/consent";
export type {
  RvmReport,
  ReportSubmission,
  ReportIssueType,
  ShareResult,
  ShareBlockReason,
} from "./reports/types";
export { ISSUE_LABELS, MAX_DESCRIPTION_LEN } from "./reports/types";

export {
  loadReturnPoints,
  fetchNearby,
  getCurrentPosition,
  sortByDistance,
  filterByPostal,
  distanceKm,
} from "./return-points/service";
export type {
  ReturnPoint,
  ReturnPointsCache,
  GeoPosition,
} from "./return-points/types";

export {
  saveEligibilityDb,
  loadEligibilityDb,
  addScanRecord,
  getScanHistory,
  clearAllData,
} from "./storage/local";
export type { ScanRecord } from "./storage/local";
