/** Angular re-exports of shared history-on-PDF / chart-link parsers. */
export {
  MAX_HISTORY_ON_REPORT_TESTS,
  type HistoryOnReportConfig,
  type HistoryOnReportParsed,
  type HistoryChartLinkSelection,
  parseHistoryOnReportConfig,
  parseHistoryOnReportJson,
  serializeHistoryOnReportJson,
  parseHistoryChartLinkSelections,
  parseHistoryChartLinkIds,
  normalizeHistoryChartLinksJson
} from '../../../../electron-main/shared/history-on-report';
