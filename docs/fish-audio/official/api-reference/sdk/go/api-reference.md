> ## Documentation Index
> Fetch the complete documentation index at: https://docs.fish.audio/llms.txt
> Use this file to discover all available pages before exploring further.

# API Reference

> Complete reference for Fish Audio Go SDK

# fishaudio

```go theme={null}
import "github.com/fishaudio/fish-audio-go"
```

## Constants

```go theme={null}
const (
    // DefaultBaseURL is the default Fish Audio API base URL.
    DefaultBaseURL = "https://api.fish.audio"

    // DefaultTimeout is the default request timeout.
    DefaultTimeout = 240 * time.Second

    // Version is the SDK version.
    Version = "1.2.0" // x-release-please-version
)
```

## type APIError

APIError is raised when the API returns an error response.

```go theme={null}
type APIError struct {
    StatusCode int
    Message    string
    Body       string
}
```

### func (\*APIError) Error

```go theme={null}
func (e *APIError) Error() string
```

### func (\*APIError) IsFishAudioError

```go theme={null}
func (e *APIError) IsFishAudioError()
```

## type ASRResponse

ASRResponse contains the result of speech-to-text transcription.

```go theme={null}
type ASRResponse struct {
    // Text is the complete transcription of the audio.
    Text string `json:"text"`
    // Duration is the total audio duration in seconds.
    Duration float64 `json:"duration"`
    // Segments contains timestamped text segments.
    Segments []ASRSegment `json:"segments"`
}
```

## type ASRSegment

ASRSegment represents a timestamped segment of transcribed text.

```go theme={null}
type ASRSegment struct {
    // Text is the transcribed text for this segment.
    Text string `json:"text"`
    // Start is the segment start time in seconds.
    Start float64 `json:"start"`
    // End is the segment end time in seconds.
    End float64 `json:"end"`
}
```

## type ASRService

ASRService provides speech-to-text operations.

```go theme={null}
type ASRService struct {
    // contains filtered or unexported fields
}
```

### func (\*ASRService) Transcribe

```go theme={null}
func (s *ASRService) Transcribe(ctx context.Context, audio []byte, params *TranscribeParams) (*ASRResponse, error)
```

Transcribe converts audio to text.

Example:

```
audio, _ := os.ReadFile("audio.mp3")
result, err := client.ASR.Transcribe(ctx, audio, &fishaudio.TranscribeParams{
    Language: "en",
})
fmt.Println(result.Text)
```

## type AccountService

AccountService provides account and billing operations.

```go theme={null}
type AccountService struct {
    // contains filtered or unexported fields
}
```

### func (\*AccountService) GetCredits

```go theme={null}
func (s *AccountService) GetCredits(ctx context.Context, params *GetCreditsParams) (*Credits, error)
```

GetCredits returns the API credit balance.

Example:

```
credits, err := client.Account.GetCredits(ctx, nil)
fmt.Printf("Available credits: %s\n", credits.Credit)
```

### func (\*AccountService) GetPackage

```go theme={null}
func (s *AccountService) GetPackage(ctx context.Context) (*Package, error)
```

GetPackage returns the user's package information.

Example:

```
pkg, err := client.Account.GetPackage(ctx)
fmt.Printf("Balance: %d/%d\n", pkg.Balance, pkg.Total)
```

## type AudioFormat

AudioFormat specifies the output audio format.

```go theme={null}
type AudioFormat string
```

```go theme={null}
const (
    AudioFormatMP3  AudioFormat = "mp3"
    AudioFormatWAV  AudioFormat = "wav"
    AudioFormatPCM  AudioFormat = "pcm"
    AudioFormatOpus AudioFormat = "opus"
)
```

## type AudioStream

AudioStream wraps an HTTP response for streaming audio data.

It provides two ways to consume audio:

* Iterate chunk-by-chunk using Next() and Bytes()
* Collect all chunks at once using Collect()

Example:

```
// Stream chunks
stream, _ := client.TTS.Stream(ctx, params)
defer stream.Close()
for stream.Next() {
    chunk := stream.Bytes()
    // process chunk
}
if err := stream.Err(); err != nil {
    // handle error
}

// Or collect all at once
stream, _ := client.TTS.Stream(ctx, params)
audio, err := stream.Collect()
```

```go theme={null}
type AudioStream struct {
    // contains filtered or unexported fields
}
```

### func (\*AudioStream) Bytes

```go theme={null}
func (s *AudioStream) Bytes() []byte
```

Bytes returns the current chunk of audio data. Only valid after a successful call to Next().

### func (\*AudioStream) Close

```go theme={null}
func (s *AudioStream) Close() error
```

Close closes the underlying response body.

### func (\*AudioStream) Collect

```go theme={null}
func (s *AudioStream) Collect() ([]byte, error)
```

Collect reads all remaining audio data and returns it as a single byte slice. This consumes the stream and closes it automatically.

### func (\*AudioStream) Err

```go theme={null}
func (s *AudioStream) Err() error
```

Err returns any error that occurred during iteration.

### func (\*AudioStream) Next

```go theme={null}
func (s *AudioStream) Next() bool
```

Next advances to the next chunk of audio data. A read can provide a final chunk and a terminal error together. Check Err after iteration.

### func (\*AudioStream) Read

```go theme={null}
func (s *AudioStream) Read(p []byte) (n int, err error)
```

Read implements io.Reader interface.

## type AuthenticationError

AuthenticationError is raised when authentication fails (401).

```go theme={null}
type AuthenticationError struct {
    *APIError
}
```

## type Author

Author represents voice model author information.

```go theme={null}
type Author struct {
    ID       string `json:"_id"`
    Nickname string `json:"nickname"`
    Avatar   string `json:"avatar"`
}
```

## type Client

Client is the Fish Audio API client.

```go theme={null}
type Client struct {

    // Services
    TTS     *TTSService
    ASR     *ASRService
    Voices  *VoicesService
    Account *AccountService
    // contains filtered or unexported fields
}
```

### func NewClient

```go theme={null}
func NewClient(opts ...ClientOption) *Client
```

NewClient creates a new Fish Audio API client.

If no API key is provided via WithAPIKey, it will fall back to the FISH\_API\_KEY environment variable.

### func (\*Client) Close

```go theme={null}
func (c *Client) Close() error
```

Close closes the HTTP client's idle connections.

## type ClientOption

ClientOption is a function that configures the Client.

```go theme={null}
type ClientOption func(*Client)
```

### func WithAPIKey

```go theme={null}
func WithAPIKey(apiKey string) ClientOption
```

WithAPIKey sets the API key for authentication.

### func WithBaseURL

```go theme={null}
func WithBaseURL(url string) ClientOption
```

WithBaseURL sets a custom base URL for the API.

### func WithHTTPClient

```go theme={null}
func WithHTTPClient(httpClient *http.Client) ClientOption
```

WithHTTPClient sets a custom HTTP client.

### func WithTimeout

```go theme={null}
func WithTimeout(timeout time.Duration) ClientOption
```

WithTimeout sets the default timeout for requests.

## type ConvertParams

ConvertParams contains parameters for TTS conversion.

```go theme={null}
type ConvertParams struct {
    // Text is the text to synthesize into speech (required).
    Text string `json:"text"`
    // Model is the TTS model to use. Options: "s2.1-pro", "s2.1-pro-free", "drama-3", "s2-pro", "s1". Default: "s2.1-pro".
    Model Model `json:"model,omitempty"`
    // ReferenceID is the voice model ID to use.
    ReferenceID string `json:"reference_id,omitempty"`
    // References is a list of reference audio for voice cloning.
    References []ReferenceAudio `json:"references,omitempty"`
    // Format is the audio output format.
    Format AudioFormat `json:"format,omitempty"`
    // Latency is the generation mode.
    Latency LatencyMode `json:"latency,omitempty"`
    // Speed is a shorthand for setting prosody speed (0.5-2.0).
    Speed float64 `json:"-"`
    // Config provides additional TTS configuration.
    Config *TTSConfig `json:"-"`
}
```

## type CreateVoiceParams

CreateVoiceParams contains parameters for creating a voice.

```go theme={null}
type CreateVoiceParams struct {
    // Title is the voice model name (required).
    Title string
    // Voices is a list of audio file bytes for training (required).
    Voices [][]byte
    // Description is the voice description.
    Description string
    // Texts are transcripts for voice samples.
    Texts []string
    // Tags are tags for categorization.
    Tags []string
    // CoverImage is the cover image bytes.
    CoverImage []byte
    // Visibility is the visibility setting. Default: "private".
    Visibility Visibility
    // TrainMode is the training mode. Default: "fast".
    TrainMode TrainMode
    // EnhanceAudioQuality indicates whether to enhance audio quality. Default: true.
    EnhanceAudioQuality *bool
}
```

## type Credits

Credits represents the user's API credit balance.

```go theme={null}
type Credits struct {
    ID             string `json:"_id"`
    UserID         string `json:"user_id"`
    Credit         string `json:"credit"`
    CreatedAt      string `json:"created_at"`
    UpdatedAt      string `json:"updated_at"`
    HasPhoneSHA256 *bool  `json:"has_phone_sha256,omitempty"`
    HasFreeCredit  *bool  `json:"has_free_credit,omitempty"`
}
```

## type FishAudioError

FishAudioError is the base interface for all Fish Audio SDK errors.

```go theme={null}
type FishAudioError interface {
    IsFishAudioError()
    // contains filtered or unexported methods
}
```

## type GetCreditsParams

GetCreditsParams contains parameters for getting credits.

```go theme={null}
type GetCreditsParams struct {
    // CheckFreeCredit indicates whether to check free credit availability.
    CheckFreeCredit bool
}
```

## type LatencyMode

LatencyMode specifies the generation latency mode.

```go theme={null}
type LatencyMode string
```

```go theme={null}
const (
    LatencyNormal   LatencyMode = "normal"
    LatencyBalanced LatencyMode = "balanced"
)
```

## type ListVoicesParams

ListVoicesParams contains parameters for listing voices.

```go theme={null}
type ListVoicesParams struct {
    // PageSize is the number of results per page. Default: 10.
    PageSize int
    // PageNumber is the page number (1-indexed). Default: 1.
    PageNumber int
    // Title filters by title.
    Title string
    // Tags filters by tags.
    Tags []string
    // SelfOnly returns only the user's own voices.
    SelfOnly bool
    // AuthorID filters by author ID.
    AuthorID string
    // Language filters by language(s).
    Language []string
    // TitleLanguage filters by title language(s).
    TitleLanguage []string
    // SortBy is the sort field. Options: "task_count", "created_at". Default: "task_count".
    SortBy string
}
```

## type Model

Model specifies the TTS model to use.

```go theme={null}
type Model string
```

```go theme={null}
const (
    // Deprecated: Use ModelS21Pro instead.
    ModelSpeech15 Model = "speech-1.5"
    // Deprecated: Use ModelS21Pro instead.
    ModelSpeech16 Model = "speech-1.6"
    // ModelS1 is the S1 model.
    //
    // Deprecated: s1 retires on 2026-12-31. Use ModelS21Pro instead.
    ModelS1 Model = "s1"
    // ModelS2Pro is the previous-generation S2 Pro model.
    ModelS2Pro Model = "s2-pro"
    // ModelS21Pro is the current flagship model and the SDK default.
    ModelS21Pro Model = "s2.1-pro"
    // ModelS21ProFree is the free tier of S2.1 Pro, available until 2026-11-30.
    ModelS21ProFree Model = "s2.1-pro-free"
    // ModelDrama3 is the Drama 3 model.
    ModelDrama3 Model = "drama-3"
)
```

## type ModelState

ModelState specifies the state of a voice model.

```go theme={null}
type ModelState string
```

```go theme={null}
const (
    ModelStateCreated  ModelState = "created"
    ModelStateTraining ModelState = "training"
    ModelStateTrained  ModelState = "trained"
    ModelStateFailed   ModelState = "failed"
)
```

## type NotFoundError

NotFoundError is raised when a resource is not found (404).

```go theme={null}
type NotFoundError struct {
    *APIError
}
```

## type Package

Package represents the user's prepaid package information.

```go theme={null}
type Package struct {
    ID         string  `json:"_id"`
    UserID     string  `json:"user_id"`
    Type       string  `json:"type"`
    Total      int     `json:"total"`
    Balance    int     `json:"balance"`
    CreatedAt  string  `json:"created_at"`
    UpdatedAt  string  `json:"updated_at"`
    FinishedAt *string `json:"finished_at,omitempty"`
}
```

## type PaginatedResponse

PaginatedResponse wraps paginated API responses.

```go theme={null}
type PaginatedResponse[T any] struct {
    Total int `json:"total"`
    Items []T `json:"items"`
}
```

## type PermissionError

PermissionError is raised when permission is denied (403).

```go theme={null}
type PermissionError struct {
    *APIError
}
```

## type Prosody

Prosody contains speech prosody settings (speed and volume).

```go theme={null}
type Prosody struct {
    // Speed is the speech speed multiplier. Range: 0.5-2.0. Default: 1.0.
    Speed float64 `json:"speed,omitempty" msgpack:"speed,omitempty"`
    // Volume is the volume adjustment in decibels. Range: -20.0 to 20.0. Default: 0.0.
    Volume float64 `json:"volume,omitempty" msgpack:"volume,omitempty"`
}
```

## type RateLimitError

RateLimitError is raised when rate limit is exceeded (429).

```go theme={null}
type RateLimitError struct {
    *APIError
}
```

## type ReferenceAudio

ReferenceAudio contains reference audio for voice cloning.

```go theme={null}
type ReferenceAudio struct {
    // Audio is the audio file bytes for the reference sample.
    Audio []byte `json:"audio" msgpack:"audio"`
    // Text is the transcription of what is spoken in the reference audio.
    Text string `json:"text" msgpack:"text"`
}
```

## type RequestOptions

RequestOptions holds per-request overrides of client defaults. It is not accepted by any exported method; its Timeout field is not applied.

```go theme={null}
type RequestOptions struct {
    // Timeout is not applied in this version.
    Timeout time.Duration

    // AdditionalHeaders are extra headers to include in the request.
    AdditionalHeaders map[string]string

    // AdditionalQueryParams are extra query parameters to include.
    AdditionalQueryParams map[string]string
}
```

## type Sample

Sample represents a sample audio for a voice model.

```go theme={null}
type Sample struct {
    Title  string `json:"title"`
    Text   string `json:"text"`
    TaskID string `json:"task_id"`
    Audio  string `json:"audio"`
}
```

## type ServerError

ServerError is raised when the server encounters an error (5xx).

```go theme={null}
type ServerError struct {
    *APIError
}
```

## type StreamParams

StreamParams contains parameters for TTS streaming.

```go theme={null}
type StreamParams struct {
    // Text is the text to synthesize into speech (required).
    Text string `json:"text"`
    // Model is the TTS model to use. Options: "s2.1-pro", "s2.1-pro-free", "drama-3", "s2-pro", "s1". Default: "s2.1-pro".
    Model Model `json:"-"`
    // ReferenceID is the voice model ID to use.
    ReferenceID string `json:"reference_id,omitempty"`
    // References is a list of reference audio for voice cloning.
    References []ReferenceAudio `json:"references,omitempty"`
    // Format is the audio output format.
    Format AudioFormat `json:"format,omitempty"`
    // Latency is the generation mode.
    Latency LatencyMode `json:"latency,omitempty"`
    // Speed is a shorthand for setting prosody speed (0.5-2.0).
    Speed float64 `json:"-"`
    // Config provides additional TTS configuration.
    Config *TTSConfig `json:"-"`
}
```

## type TTSConfig

TTSConfig is reusable configuration for text-to-speech requests.

```go theme={null}
type TTSConfig struct {
    // Model is the TTS model to use. Options: "s2.1-pro", "s2.1-pro-free", "drama-3", "s2-pro", "s1". Default: "s2.1-pro".
    Model Model `json:"model,omitempty"`
    // Format is the audio output format. Options: "mp3", "wav", "pcm", "opus". Default: "mp3".
    Format AudioFormat `json:"format,omitempty"`
    // SampleRate is the audio sample rate in Hz.
    SampleRate int `json:"sample_rate,omitempty"`
    // MP3Bitrate is the MP3 bitrate in kbps. Options: 64, 128, 192. Default: 128.
    MP3Bitrate int `json:"mp3_bitrate,omitempty"`
    // OpusBitrate is the Opus bitrate in bits per second, used when Format is "opus".
    // Options: -1000 (automatic), 24000, 32000, 48000, 64000. When zero, the field is
    // not sent and the API uses -1000 (automatic).
    OpusBitrate int `json:"opus_bitrate,omitempty"`
    // Normalize indicates whether to normalize/clean the input text. Default: true.
    Normalize *bool `json:"normalize,omitempty"`
    // ChunkLength is the text segment size for processing. Range: 100-300. When
    // zero, the field is not sent and the API uses 300.
    ChunkLength int `json:"chunk_length,omitempty"`
    // Latency is the generation mode. Options: "normal", "balanced". Default: "balanced".
    Latency LatencyMode `json:"latency,omitempty"`
    // ReferenceID is the voice model ID from fish.audio.
    ReferenceID string `json:"reference_id,omitempty"`
    // References is a list of reference audio samples for instant voice cloning.
    References []ReferenceAudio `json:"references,omitempty"`
    // Prosody contains speech speed and volume settings.
    Prosody *Prosody `json:"prosody,omitempty"`
    // TopP is the nucleus sampling parameter. Range: 0.0-1.0. Default: 0.7.
    TopP float64 `json:"top_p,omitempty"`
    // Temperature is the randomness in generation. Range: 0.0-1.0. Default: 0.7.
    Temperature float64 `json:"temperature,omitempty"`
}
```

## type TTSService

TTSService provides text-to-speech operations.

```go theme={null}
type TTSService struct {
    // contains filtered or unexported fields
}
```

### func (\*TTSService) Convert

```go theme={null}
func (s *TTSService) Convert(ctx context.Context, params *ConvertParams) ([]byte, error)
```

Convert generates speech from text and returns the complete audio.

### func (\*TTSService) Stream

```go theme={null}
func (s *TTSService) Stream(ctx context.Context, params *StreamParams) (*AudioStream, error)
```

Stream generates speech from text and returns an audio stream.

### func (\*TTSService) StreamWebSocket

```go theme={null}
func (s *TTSService) StreamWebSocket(ctx context.Context, textChan <-chan string, params *StreamParams, opts *WebSocketOptions) (*WebSocketAudioStream, error)
```

StreamWebSocket streams text to speech over WebSocket for real-time generation.

If the connection cannot be opened or the start message cannot be sent, it returns a nil stream and the error.

The textChan receives text chunks to synthesize. Close the channel to end streaming. Returns a WebSocketAudioStream that can be iterated for audio chunks.

## type TrainMode

TrainMode specifies the training mode for voice models.

```go theme={null}
type TrainMode string
```

```go theme={null}
const (
    TrainModeFast TrainMode = "fast"
)
```

## type TranscribeParams

TranscribeParams contains parameters for ASR transcription.

```go theme={null}
type TranscribeParams struct {
    // Language is the language code (e.g., "en", "zh"). Auto-detected if empty.
    Language string
    // IncludeTimestamps indicates whether to include timestamp information. Default: true.
    IncludeTimestamps *bool
}
```

## type UpdateVoiceParams

UpdateVoiceParams contains parameters for updating a voice.

```go theme={null}
type UpdateVoiceParams struct {
    // Title is the new title.
    Title string
    // Description is the new description.
    Description string
    // CoverImage is the new cover image bytes.
    CoverImage []byte
    // Visibility is the new visibility setting.
    Visibility Visibility
    // Tags are the new tags.
    Tags []string
}
```

## type ValidationError

ValidationError is raised when request validation fails (422).

```go theme={null}
type ValidationError struct {
    *APIError
}
```

## type Visibility

Visibility specifies the visibility of a voice model.

```go theme={null}
type Visibility string
```

```go theme={null}
const (
    VisibilityPublic  Visibility = "public"
    VisibilityUnlist  Visibility = "unlist"
    VisibilityPrivate Visibility = "private"
)
```

## type Voice

Voice represents a voice model.

```go theme={null}
type Voice struct {
    ID             string     `json:"_id"`
    Type           string     `json:"type"`
    Title          string     `json:"title"`
    Description    string     `json:"description"`
    CoverImage     string     `json:"cover_image"`
    TrainMode      TrainMode  `json:"train_mode"`
    State          ModelState `json:"state"`
    Tags           []string   `json:"tags"`
    Samples        []Sample   `json:"samples"`
    CreatedAt      time.Time  `json:"created_at"`
    UpdatedAt      time.Time  `json:"updated_at"`
    Languages      []string   `json:"languages"`
    Visibility     Visibility `json:"visibility"`
    LockVisibility bool       `json:"lock_visibility"`
    LikeCount      int        `json:"like_count"`
    MarkCount      int        `json:"mark_count"`
    SharedCount    int        `json:"shared_count"`
    TaskCount      int        `json:"task_count"`
    Liked          bool       `json:"liked"`
    Marked         bool       `json:"marked"`
    Author         Author     `json:"author"`
}
```

## type VoicesService

VoicesService provides voice management operations.

```go theme={null}
type VoicesService struct {
    // contains filtered or unexported fields
}
```

### func (\*VoicesService) Create

```go theme={null}
func (s *VoicesService) Create(ctx context.Context, params *CreateVoiceParams) (*Voice, error)
```

Create creates/clones a new voice.

### func (\*VoicesService) Delete

```go theme={null}
func (s *VoicesService) Delete(ctx context.Context, voiceID string) error
```

Delete deletes a voice.

### func (\*VoicesService) Get

```go theme={null}
func (s *VoicesService) Get(ctx context.Context, voiceID string) (*Voice, error)
```

Get returns a voice by ID.

### func (\*VoicesService) List

```go theme={null}
func (s *VoicesService) List(ctx context.Context, params *ListVoicesParams) (*PaginatedResponse[Voice], error)
```

List returns available voices/models.

### func (\*VoicesService) Update

```go theme={null}
func (s *VoicesService) Update(ctx context.Context, voiceID string, params *UpdateVoiceParams) error
```

Update updates voice metadata.

## type WebSocketAudioStream

WebSocketAudioStream wraps WebSocket audio chunks for iteration.

```go theme={null}
type WebSocketAudioStream struct {
    // contains filtered or unexported fields
}
```

### func (\*WebSocketAudioStream) Bytes

```go theme={null}
func (s *WebSocketAudioStream) Bytes() []byte
```

Bytes returns the current chunk of audio data.

### func (\*WebSocketAudioStream) Close

```go theme={null}
func (s *WebSocketAudioStream) Close() error
```

Close closes the stream.

### func (\*WebSocketAudioStream) Collect

```go theme={null}
func (s *WebSocketAudioStream) Collect() ([]byte, error)
```

Collect reads all audio chunks and returns them as a single byte slice. A nil error does not prove that the audio is complete.

### func (\*WebSocketAudioStream) Err

```go theme={null}
func (s *WebSocketAudioStream) Err() error
```

Err returns the error the stream reported, if any. A nil error does not prove that the audio is complete.

### func (\*WebSocketAudioStream) Next

```go theme={null}
func (s *WebSocketAudioStream) Next() bool
```

Next advances to the next chunk of audio data. Returns false when there are no more chunks or an error occurred.

### func (\*WebSocketAudioStream) Read

```go theme={null}
func (s *WebSocketAudioStream) Read(p []byte) (n int, err error)
```

Read implements io.Reader interface. In this version it can return io.EOF although the stream failed.

## type WebSocketError

WebSocketError reports that a WebSocket stream failed.

In this version a WebSocketAudioStream can end without reporting an error although the stream failed, so a nil error does not prove that the audio is complete.

```go theme={null}
type WebSocketError struct {
    Message string
}
```

### func (\*WebSocketError) Error

```go theme={null}
func (e *WebSocketError) Error() string
```

### func (\*WebSocketError) IsFishAudioError

```go theme={null}
func (e *WebSocketError) IsFishAudioError()
```

## type WebSocketOptions

WebSocketOptions configures WebSocket connections.

```go theme={null}
type WebSocketOptions struct {
    // PingTimeout is not used by text to speech in this version.
    // DefaultWebSocketOptions sets it to 20 seconds.
    PingTimeout time.Duration

    // PingInterval is not used by text to speech in this version.
    // DefaultWebSocketOptions sets it to 20 seconds.
    PingInterval time.Duration

    // MaxMessageSize is the maximum message size in bytes.
    // Default: 10 MiB.
    MaxMessageSize int64

    // ReadBufferSize is the size of the read buffer.
    ReadBufferSize int

    // WriteBufferSize is the size of the write buffer.
    WriteBufferSize int
}
```

### func DefaultWebSocketOptions

```go theme={null}
func DefaultWebSocketOptions() *WebSocketOptions
```

DefaultWebSocketOptions returns WebSocketOptions with default values.

Generated by [gomarkdoc](https://github.com/princjef/gomarkdoc)


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.