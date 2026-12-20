use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolMode {
    Merge,
    Split,
    Organize,
    Compress,
    Image,
    Protect,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DocStatus {
    Ok,
    Locked,
    Corrupt,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CompressPreset {
    High,
    Balanced,
    #[serde(rename = "10mb")]
    TenMb,
    #[serde(rename = "5mb")]
    FiveMb,
    Ultra,
    Custom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OutputDirPolicy {
    SameAsSource,
    CustomFolder,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImageFormat {
    Jpg,
    Png,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SplitMode {
    Pick,
    Cut,
    Range,
    Every,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(try_from = "u16", into = "u16")]
pub enum ImageDpi {
    Standard,
    High,
}

impl TryFrom<u16> for ImageDpi {
    type Error = &'static str;
    fn try_from(value: u16) -> Result<Self, Self::Error> {
        match value {
            150 => Ok(Self::Standard),
            300 => Ok(Self::High),
            _ => Err(crate::i18n::tr(
                "해상도는 150 또는 300 DPI여야 합니다.",
                "Resolution must be 150 or 300 DPI.",
            )),
        }
    }
}
impl From<ImageDpi> for u16 {
    fn from(value: ImageDpi) -> Self {
        match value {
            ImageDpi::Standard => 150,
            ImageDpi::High => 300,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectPageMeta {
    pub page_number: u32,
    pub rotation: i32,
    pub width_pt: f32,
    pub height_pt: f32,
    pub is_blank_suspect: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectPdfResult {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub pages: usize,
    #[serde(default)]
    pub source_type: SourceType,
    pub status: DocStatus,
    pub error_message: Option<String>,
    pub page_meta: Vec<InspectPageMeta>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPageRequest {
    pub path: String,
    pub page_number: u32,
    pub max_width_px: u32,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderPageResult {
    pub data_url: String,
    pub width_px: u32,
    pub height_px: u32,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressCompareRequest {
    #[serde(default)]
    pub text_policy: TextPolicy,
    #[serde(default)]
    pub target_bytes: Option<u64>,
    #[serde(default)]
    pub max_width_px: Option<u32>,
    pub path: String,
    pub page_number: u32,
    pub preset: CompressPreset,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressCompareResult {
    pub before_data_url: String,
    pub after_data_url: String,
    pub before_bytes: u64,
    pub estimated_after_bytes: u64,
    pub dpi_label: String,
    #[serde(default)]
    pub candidate_id: Option<String>,
    #[serde(default)]
    pub actual_after_bytes: u64,
    #[serde(default)]
    pub rasterized: bool,
    #[serde(default)]
    pub target_missed: bool,
    #[serde(default)]
    pub unchanged_kept: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EstimateCompressionDocInput {
    pub path: String,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EstimateCompressionRequest {
    pub docs: Vec<EstimateCompressionDocInput>,
    pub preset: CompressPreset,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EstimateCompressionResult {
    pub before_bytes: u64,
    pub estimated_after_bytes: u64,
    pub saved_pct: u8,
    pub image_share_pct: u8,
    pub low_potential: bool,
    pub note: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSpecInput {
    #[serde(alias = "sourcePath")]
    pub doc_path: String,
    pub page_number: u32,
    pub rotation: i32,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteJobRequest {
    pub job_id: String,
    pub tool: ToolMode,
    pub pages: Vec<PageSpecInput>,
    pub output_dir_policy: OutputDirPolicy,
    pub custom_output_dir: Option<String>,
    pub output_file_name: String,
    pub merge_also_compress: bool,
    pub merge_auto_fix_rot: bool,
    pub compress_preset: CompressPreset,
    #[serde(default)]
    pub text_policy: TextPolicy,
    #[serde(default)]
    pub target_bytes: Option<u64>,
    #[serde(default)]
    pub candidate_id: Option<String>,
    #[serde(default)]
    pub image_page_fit: ImagePageFit,
    #[serde(default)]
    pub protect: Option<ProtectOptions>,
    pub split_mode: SplitMode,
    pub split_cut_after_indices: Vec<usize>,
    pub split_every: usize,
    pub image_format: ImageFormat,
    pub image_dpi: ImageDpi,
    pub auto_open_folder: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExecuteJobResult {
    pub job_id: String,
    pub ok: bool,
    pub cancelled: bool,
    #[serde(default)]
    pub rasterized: bool,
    #[serde(default)]
    pub target_missed: bool,
    #[serde(default)]
    pub unchanged_kept: bool,
    #[serde(default)]
    pub preserved_text: bool,
    pub output_paths: Vec<String>,
    pub primary_output_path: String,
    pub output_dir: String,
    pub before_bytes: u64,
    pub after_bytes: u64,
    pub duration_ms: u64,
    pub page_count: usize,
    pub file_count: usize,
    pub auto_fixed_rot_count: usize,
    pub error_message: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobProgressEvent {
    pub job_id: String,
    pub percent: u8,
    pub current_step: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSinglePageRequest {
    pub path: String,
    pub page_number: u32,
    pub rotation: i32,
    pub format: ImageFormat,
    pub dpi: ImageDpi,
    pub output_dir_policy: OutputDirPolicy,
    pub custom_output_dir: Option<String>,
    #[serde(default, skip_serializing)]
    pub password: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSinglePageResult {
    pub output_path: String,
    pub size_bytes: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TextPolicy {
    #[default]
    Preserve,
    AllowRaster,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceType {
    #[default]
    Pdf,
    Image,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImagePageFit {
    #[default]
    A4,
    Original,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProtectMode {
    Lock,
    Unlock,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProtectOptions {
    pub mode: ProtectMode,
    #[serde(default, skip_serializing)]
    pub new_password: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplorerMenuStatus {
    pub enabled: bool,
    pub needs_repair: bool,
    pub cli_path: Option<String>,
    pub registered_commands: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbSourceRegistration {
    pub source_token: String,
}
