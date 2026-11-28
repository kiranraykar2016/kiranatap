import { useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Check, Copy, Download, Printer, QrCode, X } from 'lucide-react';
import { SHOP_NAME } from '../constants/shopData';

interface CounterQrModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MULTILINGUAL_CALLOUTS = [
  { label: 'हिन्दी', text: 'स्कैन करें और ऑर्डर करें' },
  { label: 'ಕನ್ನಡ', text: 'ಸ್ಕ್ಯಾನ್ ಮಾಡಿ ಆರ್ಡರ್ ಮಾಡಿ' },
  { label: 'தமிழ்', text: 'ஸ்கேன் செய்து ஆர்டர் செய்யுங்கள்' },
] as const;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapMonoText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  if (!text) return [];
  const lines: string[] = [];
  let current = '';
  for (const ch of text) {
    const candidate = current + ch;
    if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
    } else {
      current = candidate;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

export function CounterQrModal({ isOpen, onClose }: CounterQrModalProps) {
  const qrContainerRef = useRef<HTMLDivElement | null>(null);
  const [downloadStatus, setDownloadStatus] = useState<'idle' | 'downloaded' | 'error'>('idle');
  const [copied, setCopied] = useState(false);

  const shopUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/shop` : '/shop';

  useEffect(() => {
    if (!isOpen) {
      setDownloadStatus('idle');
      setCopied(false);
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyUrl = async () => {
    if (!shopUrl) return;
    try {
      await navigator.clipboard.writeText(shopUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadPosterPng = () => {
    try {
      const sourceCanvas = qrContainerRef.current?.querySelector('canvas');
      if (!sourceCanvas) {
        setDownloadStatus('error');
        return;
      }

      const width = 1200;
      const height = 1600;
      const posterCanvas = document.createElement('canvas');
      posterCanvas.width = width;
      posterCanvas.height = height;
      const ctx = posterCanvas.getContext('2d');
      if (!ctx) {
        setDownloadStatus('error');
        return;
      }

      const sansFont =
        '"Plus Jakarta Sans", "Noto Sans Devanagari", "Noto Sans Kannada", "Noto Sans Tamil", system-ui, -apple-system, sans-serif';
      const monoFont = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

      // Crisp white background
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      // Outer print frame
      drawRoundedRect(ctx, 52, 52, width - 104, height - 104, 40);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0, 128, 105, 0.28)';
      ctx.stroke();

      // Top brand accent strip inside frame
      ctx.save();
      drawRoundedRect(ctx, 52, 52, width - 104, height - 104, 40);
      ctx.clip();
      ctx.fillStyle = '#008069';
      ctx.fillRect(52, 52, width - 104, 20);
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // Brand wordmark
      ctx.fillStyle = '#008069';
      ctx.font = `800 76px ${sansFont}`;
      ctx.fillText(SHOP_NAME, width / 2, 168);

      // Primary English CTA
      ctx.fillStyle = '#111b21';
      ctx.font = `700 40px ${sansFont}`;
      ctx.fillText('Scan to Order at the Counter', width / 2, 246);

      // Multilingual callouts
      ctx.fillStyle = '#3b4a54';
      ctx.font = `600 28px ${sansFont}`;
      ctx.fillText(
        `${MULTILINGUAL_CALLOUTS[0].text}  ·  ${MULTILINGUAL_CALLOUTS[1].text}`,
        width / 2,
        318
      );
      ctx.fillText(MULTILINGUAL_CALLOUTS[2].text, width / 2, 366);

      // QR frame card
      const qrBoxSize = 620;
      const qrBoxX = (width - qrBoxSize) / 2;
      const qrBoxY = 426;
      drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 32);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(17, 27, 33, 0.14)';
      ctx.stroke();

      // Draw crisp QR canvas without smoothing
      const qrDrawSize = 548;
      const qrDrawX = (width - qrDrawSize) / 2;
      const qrDrawY = qrBoxY + (qrBoxSize - qrDrawSize) / 2;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sourceCanvas, qrDrawX, qrDrawY, qrDrawSize, qrDrawSize);
      ctx.imageSmoothingEnabled = true;

      // Walk-in ordering instructions
      ctx.fillStyle = '#111b21';
      ctx.font = `700 30px ${sansFont}`;
      ctx.fillText('Tap items, type, or speak your order', width / 2, 1132);

      ctx.fillStyle = '#54656f';
      ctx.font = `500 27px ${sansFont}`;
      ctx.fillText('English  ·  हिन्दी (Hindi)  ·  ಕನ್ನಡ (Kannada)  ·  தமிழ் (Tamil)', width / 2, 1184);

      ctx.fillStyle = '#667781';
      ctx.font = `500 24px ${sansFont}`;
      ctx.fillText(
        'Show your pickup token number at the counter once confirmed.',
        width / 2,
        1242
      );

      // Hairline divider
      ctx.beginPath();
      ctx.moveTo(140, 1308);
      ctx.lineTo(width - 140, 1308);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(17, 27, 33, 0.10)';
      ctx.stroke();

      // Store address label + wrapped monospace URL
      ctx.fillStyle = '#667781';
      ctx.font = `600 22px ${sansFont}`;
      ctx.fillText('Live Customer Store Address', width / 2, 1358);

      ctx.fillStyle = '#111b21';
      ctx.font = `500 24px ${monoFont}`;
      const urlLines = wrapMonoText(ctx, shopUrl, width - 220).slice(0, 3);
      urlLines.forEach((line, index) => {
        ctx.fillText(line, width / 2, 1406 + index * 34);
      });

      const dataUrl = posterCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = 'kiranatap-counter-qr-poster.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setDownloadStatus('downloaded');
      window.setTimeout(() => setDownloadStatus('idle'), 2200);
    } catch {
      setDownloadStatus('error');
    }
  };

  const handlePrintPoster = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="counter-qr-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="print-poster-shell fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 sm:p-6 overflow-y-auto"
    >
      <div className="print-poster-dialog w-full max-w-lg bg-white border border-black/10 rounded-2xl shadow-xl overflow-hidden my-auto">
        {/* Modal Header (hidden on print) */}
        <div className="no-print flex items-center justify-between gap-4 px-5 py-4 border-b border-black/8">
          <div className="flex items-center gap-2.5 min-w-0">
            <QrCode className="w-5 h-5 text-[#008069] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2
                id="counter-qr-modal-title"
                className="text-sm font-semibold text-[#111b21] truncate"
              >
                Counter QR Code Poster
              </h2>
              <p className="text-xs text-[#667781] truncate">
                Generated locally for customer walk-in ordering at /shop
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Counter QR Code modal"
            className="w-10 h-10 rounded-lg border border-black/10 bg-white hover:bg-[#F5F6F6] text-[#54656f] hover:text-[#111b21] flex items-center justify-center transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008069]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Printable Poster Area */}
        <div className="p-5 sm:p-6 bg-[#F7F8FA] print-poster-body">
          <div className="print-only-poster bg-white border border-[#008069]/30 rounded-2xl overflow-hidden text-center">
            <div className="h-2 w-full bg-[#008069]" aria-hidden="true" />

            <div className="px-6 py-6 sm:px-8 sm:py-7 space-y-5">
              <div className="space-y-1.5">
                <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#008069]">
                  {SHOP_NAME}
                </div>
                <p className="text-sm sm:text-base font-semibold text-[#111b21]">
                  Scan to Order at the Counter
                </p>
                <div className="pt-1 space-y-0.5 text-xs text-[#3b4a54] leading-relaxed">
                  <p>
                    {MULTILINGUAL_CALLOUTS[0].text}
                    <span className="mx-1.5 text-[#667781]" aria-hidden="true">
                      ·
                    </span>
                    {MULTILINGUAL_CALLOUTS[1].text}
                  </p>
                  <p>{MULTILINGUAL_CALLOUTS[2].text}</p>
                </div>
              </div>

              <div className="flex justify-center">
                <div
                  ref={qrContainerRef}
                  className="p-3.5 bg-white border border-black/12 rounded-2xl inline-flex items-center justify-center"
                >
                  <QRCodeCanvas
                    value={shopUrl}
                    size={232}
                    level="H"
                    marginSize={2}
                    bgColor="#FFFFFF"
                    fgColor="#111b21"
                    title={`QR code for ${SHOP_NAME} customer shop`}
                  />
                </div>
              </div>

              <div className="space-y-1 text-xs text-[#54656f] leading-relaxed">
                <p className="font-semibold text-[#111b21]">
                  Tap items, type, or speak your order
                </p>
                <p>English · हिन्दी (Hindi) · ಕನ್ನಡ (Kannada) · தமிழ் (Tamil)</p>
                <p className="text-[11px] text-[#667781] pt-0.5">
                  Show your pickup token number at the counter once confirmed.
                </p>
              </div>

              <div className="pt-3 border-t border-black/8 space-y-1.5">
                <div className="text-[11px] text-[#667781]">Live Customer Store Address</div>
                <div className="flex items-center justify-center gap-2">
                  <span className="text-xs font-mono text-[#111b21] break-all select-all">
                    {shopUrl}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    aria-label="Copy customer shop URL"
                    className="no-print inline-flex items-center gap-1 px-2 py-1 rounded-md border border-black/10 bg-[#F7F8FA] hover:bg-[#ECEFF1] text-[11px] font-medium text-[#54656f] hover:text-[#111b21] transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008069]"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3 h-3 text-[#008069]" aria-hidden="true" />
                        <span className="text-[#008069]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {downloadStatus === 'error' && (
            <p
              role="alert"
              className="no-print mt-3 text-xs text-[#991B1B] text-center"
            >
              Unable to export PNG right now. Use Print Poster to save or print directly.
            </p>
          )}
        </div>

        {/* Modal Footer Actions (hidden on print) */}
        <div className="no-print flex flex-wrap items-center justify-end gap-2.5 px-5 py-4 bg-white border-t border-black/8">
          <button
            type="button"
            onClick={handleDownloadPosterPng}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[42px] rounded-xl border border-black/15 bg-white hover:bg-[#F5F6F6] text-xs font-semibold text-[#111b21] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008069]"
          >
            {downloadStatus === 'downloaded' ? (
              <>
                <Check className="w-4 h-4 text-[#008069]" aria-hidden="true" />
                <span className="text-[#008069]">Downloaded PNG</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4 text-[#008069]" aria-hidden="true" />
                <span>Download PNG</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handlePrintPoster}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[42px] rounded-xl bg-[#008069] hover:bg-[#006c58] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#008069] focus-visible:ring-offset-1"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            <span>Print Poster</span>
          </button>
        </div>
      </div>
    </div>
  );
}
