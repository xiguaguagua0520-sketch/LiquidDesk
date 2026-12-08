using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

[assembly: System.Reflection.AssemblyTitle("LiquidThumbProvider")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace LiquidThumbProvider
{
    public enum WTS_ALPHATYPE : uint
    {
        WTSAT_UNKNOWN = 0,
        WTSAT_RGB = 1,
        WTSAT_ARGB = 2
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("b824b49d-22ac-4161-ac8a-9916e8fa3f7f")]
    public interface IInitializeWithStream
    {
        void Initialize(IStream pstream, uint grfMode);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("b7d14566-0509-4cce-a71f-0a554233bd9b")]
    public interface IInitializeWithFile
    {
        void Initialize([MarshalAs(UnmanagedType.LPWStr)] string pszFilePath, uint grfMode);
    }

    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("e357fccd-a995-4576-b01f-234630154e96")]
    public interface IThumbnailProvider
    {
        void GetThumbnail(uint cx, out IntPtr phbmp, out WTS_ALPHATYPE pdwAlpha);
    }

    internal sealed class RandomAccessSource : IDisposable
    {
        private readonly IStream _comStream;
        private readonly FileStream _fileStream;
        private readonly long _length;
        private readonly IntPtr _ptrBuf;

        public long Length { get { return _length; } }

        public RandomAccessSource(IStream comStream)
        {
            _comStream = comStream;
            _ptrBuf = Marshal.AllocCoTaskMem(8);
            System.Runtime.InteropServices.ComTypes.STATSTG stat;
            comStream.Stat(out stat, 1);
            _length = stat.cbSize;
        }

        public RandomAccessSource(string filePath)
        {
            _fileStream = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            _length = _fileStream.Length;
            _ptrBuf = IntPtr.Zero;
        }

        public int ReadAt(long offset, byte[] buffer, int count)
        {
            if (offset < 0 || offset >= _length || count <= 0) return 0;
            int toRead = (int)Math.Min(count, _length - offset);
            if (_fileStream != null)
            {
                _fileStream.Seek(offset, SeekOrigin.Begin);
                int gotTotal = 0;
                while (gotTotal < toRead)
                {
                    int n = _fileStream.Read(buffer, gotTotal, toRead - gotTotal);
                    if (n <= 0) break;
                    gotTotal += n;
                }
                return gotTotal;
            }
            else
            {
                _comStream.Seek(offset, 0 /* STREAM_SEEK_SET */, _ptrBuf);
                int gotTotal = 0;
                byte[] chunk = new byte[Math.Min(65536, toRead)];
                while (gotTotal < toRead)
                {
                    int req = Math.Min(chunk.Length, toRead - gotTotal);
                    _comStream.Read(chunk, req, _ptrBuf);
                    int got = Marshal.ReadInt32(_ptrBuf);
                    if (got <= 0) break;
                    Buffer.BlockCopy(chunk, 0, buffer, gotTotal, got);
                    gotTotal += got;
                }
                return gotTotal;
            }
        }

        public byte[] ReadBytes(long offset, int count)
        {
            byte[] buf = new byte[count];
            int got = ReadAt(offset, buf, count);
            if (got < count) Array.Resize(ref buf, got);
            return buf;
        }

        public void Dispose()
        {
            if (_fileStream != null) _fileStream.Dispose();
            if (_ptrBuf != IntPtr.Zero) Marshal.FreeCoTaskMem(_ptrBuf);
        }
    }

    [ComVisible(true)]
    [ClassInterface(ClassInterfaceType.None)]
    [Guid("7F3A9C2E-6B41-4D8E-9A15-5E2C8B4D10A1")]
    [ProgId("LiquidDesk.ThumbnailProvider")]
    public class ThumbnailHandler : IInitializeWithStream, IInitializeWithFile, IThumbnailProvider
    {
        private IStream _comStream;
        private string _filePath;

        public void Initialize(IStream pstream, uint grfMode)
        {
            _comStream = pstream;
        }

        public void Initialize(string pszFilePath, uint grfMode)
        {
            _filePath = pszFilePath;
        }

        public void GetThumbnail(uint cx, out IntPtr phbmp, out WTS_ALPHATYPE pdwAlpha)
        {
            phbmp = IntPtr.Zero;
            pdwAlpha = WTS_ALPHATYPE.WTSAT_RGB;

            int maxDim = (int)Math.Max(32, Math.Min(cx, 1024));
            Bitmap bmp = null;
            try
            {
                RandomAccessSource src = null;
                if (_comStream != null)
                {
                    src = new RandomAccessSource(_comStream);
                }
                else if (!string.IsNullOrEmpty(_filePath) && File.Exists(_filePath))
                {
                    src = new RandomAccessSource(_filePath);
                }

                if (src == null || src.Length < 16)
                {
                    Marshal.ThrowExceptionForHR(unchecked((int)0x80004005));
                }

                using (src)
                {
                    byte[] head = src.ReadBytes(0, 26);
                    if (head.Length >= 26 && head[0] == '8' && head[1] == 'B' && head[2] == 'P' && head[3] == 'S')
                    {
                        bmp = DecodePsd(src, head, maxDim);
                    }
                    else
                    {
                        byte[] scan = src.ReadBytes(0, (int)Math.Min(src.Length, 4L * 1024 * 1024));
                        bmp = DecodeAiOrPdfPreview(scan);
                    }
                }

                if (bmp == null)
                {
                    Marshal.ThrowExceptionForHR(unchecked((int)0x80004005));
                }

                using (var resized = FitBitmap(bmp, maxDim))
                {
                    phbmp = resized.GetHbitmap(Color.Transparent);
                    pdwAlpha = WTS_ALPHATYPE.WTSAT_ARGB;
                }
            }
            catch (COMException)
            {
                throw;
            }
            catch
            {
                Marshal.ThrowExceptionForHR(unchecked((int)0x80004005));
            }
            finally
            {
                if (bmp != null) bmp.Dispose();
            }
        }

        private static ushort ReadU16BE(byte[] b, int o)
        {
            return (ushort)((b[o] << 8) | b[o + 1]);
        }

        private static uint ReadU32BE(byte[] b, int o)
        {
            return ((uint)b[o] << 24) | ((uint)b[o + 1] << 16) | ((uint)b[o + 2] << 8) | b[o + 3];
        }

        private static ulong ReadU64BE(byte[] b, int o)
        {
            return ((ulong)ReadU32BE(b, o) << 32) | ReadU32BE(b, o + 4);
        }

        private static uint ReadU32At(RandomAccessSource src, long pos)
        {
            byte[] b = src.ReadBytes(pos, 4);
            if (b.Length < 4) return 0;
            return ReadU32BE(b, 0);
        }

        private static ulong ReadU64At(RandomAccessSource src, long pos)
        {
            byte[] b = src.ReadBytes(pos, 8);
            if (b.Length < 8) return 0;
            return ReadU64BE(b, 0);
        }

        private static Bitmap DecodePsd(RandomAccessSource src, byte[] head, int maxDim)
        {
            ushort version = ReadU16BE(head, 4);
            bool big = version == 2;
            ushort channels = ReadU16BE(head, 12);
            int h = (int)ReadU32BE(head, 14);
            int w = (int)ReadU32BE(head, 18);
            ushort depth = ReadU16BE(head, 22);
            ushort mode = ReadU16BE(head, 24);

            long pos = 26;
            uint cmLen = ReadU32At(src, pos);
            pos += 4 + cmLen;

            uint resLen = ReadU32At(src, pos);
            pos += 4;
            long resStart = pos;
            pos += resLen;

            // 1. 优先读取内置 8BIM 1036 / 1033 JPEG 缩略图
            Bitmap thumb = null;
            if (resLen > 0 && resLen <= 32 * 1024 * 1024)
            {
                byte[] resBuf = src.ReadBytes(resStart, (int)resLen);
                thumb = ExtractPsdResourceThumb(resBuf);
                if (thumb != null && Math.Max(thumb.Width, thumb.Height) >= Math.Min(96, maxDim))
                {
                    return thumb;
                }
            }

            // 2. 随机寻址解码合成图（支持超大 100MB+ 8/16-bit Grayscale/RGB/CMYK + Raw/RLE）
            try
            {
                ulong lmLen = big ? ReadU64At(src, pos) : ReadU32At(src, pos);
                pos += (big ? 8 : 4) + (long)lmLen;
                if (pos + 2 < src.Length)
                {
                    Bitmap full = DecodePsdComposite(src, pos, w, h, channels, depth, mode, big, maxDim);
                    if (full != null)
                    {
                        if (thumb != null) thumb.Dispose();
                        return full;
                    }
                }
            }
            catch
            {
                // 回退到内置小缩略图
            }

            return thumb;
        }

        private static Bitmap ExtractPsdResourceThumb(byte[] b)
        {
            int end = b.Length;
            int off = 0;
            while (off + 12 <= end)
            {
                if (b[off] != '8' || b[off + 1] != 'B' || b[off + 2] != 'I' || b[off + 3] != 'M') break;
                ushort id = ReadU16BE(b, off + 4);
                int nameLen = b[off + 6];
                int nameTotal = 1 + nameLen + ((1 + nameLen) % 2);
                int sizePos = off + 6 + nameTotal;
                if (sizePos + 4 > end) break;
                uint size = ReadU32BE(b, sizePos);
                int dataPos = sizePos + 4;
                if ((id == 1036 || id == 1033) && dataPos + 28 <= end)
                {
                    uint fmt = ReadU32BE(b, dataPos);
                    if (fmt == 1)
                    {
                        int jpegOff = dataPos + 28;
                        int jpegLen = (int)Math.Min(size - 28, end - jpegOff);
                        if (jpegLen > 32)
                        {
                            using (var ms = new MemoryStream(b, jpegOff, jpegLen, false))
                            using (var img = Image.FromStream(ms))
                            {
                                return new Bitmap(img);
                            }
                        }
                    }
                }
                off = dataPos + (int)size + (int)(size % 2);
            }
            return null;
        }

        private static byte[] UnpackBits(byte[] src, int dstLen)
        {
            byte[] dst = new byte[dstLen];
            int i = 0;
            int end = src.Length;
            int o = 0;
            while (i < end && o < dstLen)
            {
                sbyte n = unchecked((sbyte)src[i++]);
                if (n >= 0)
                {
                    int c = n + 1;
                    int copy = Math.Min(c, Math.Min(end - i, dstLen - o));
                    Buffer.BlockCopy(src, i, dst, o, copy);
                    i += c;
                    o += copy;
                }
                else if (n != -128)
                {
                    if (i >= end) break;
                    byte val = src[i++];
                    int c = 1 - n;
                    int fill = Math.Min(c, dstLen - o);
                    for (int k = 0; k < fill; k++) dst[o + k] = val;
                    o += fill;
                }
            }
            return dst;
        }

        private static Bitmap DecodePsdComposite(
            RandomAccessSource src,
            long dataStart,
            int w,
            int h,
            int channels,
            int depth,
            int mode,
            bool big,
            int maxDim
        )
        {
            int colorCh = mode == 1 ? 1 : mode == 3 ? 3 : mode == 4 ? 4 : 0;
            int bytesPer = depth == 16 ? 2 : depth == 8 ? 1 : 0;
            if (colorCh == 0 || bytesPer == 0 || channels < colorCh || w <= 0 || h <= 0) return null;

            byte[] cmpBuf = src.ReadBytes(dataStart, 2);
            if (cmpBuf.Length < 2) return null;
            ushort cmp = ReadU16BE(cmpBuf, 0);
            if (cmp != 0 && cmp != 1) return null;

            int step = Math.Max(1, (int)Math.Ceiling(Math.Max(w, h) / (double)maxDim));
            int ow = Math.Max(1, w / step);
            int oh = Math.Max(1, h / step);
            int rowBytes = w * bytesPer;
            long planeBytes = (long)rowBytes * h;

            long[] rowOffsets = null;
            int[] rowLengths = null;
            if (cmp == 1)
            {
                int entrySize = big ? 4 : 2;
                int count = channels * h;
                int tableBytes = count * entrySize;
                byte[] table = src.ReadBytes(dataStart + 2, tableBytes);
                if (table.Length < tableBytes) return null;
                rowOffsets = new long[count];
                rowLengths = new int[count];
                long acc = dataStart + 2 + tableBytes;
                for (int i = 0; i < count; i++)
                {
                    int len = big
                        ? (int)ReadU32BE(table, i * 4)
                        : ReadU16BE(table, i * 2);
                    rowOffsets[i] = acc;
                    rowLengths[i] = len;
                    acc += len;
                }
            }

            var bmp = new Bitmap(ow, oh, PixelFormat.Format32bppArgb);
            var rect = new Rectangle(0, 0, ow, oh);
            var bd = bmp.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try
            {
                byte[] pixels = new byte[ow * oh * 4];
                byte[][] rows = new byte[colorCh][];

                for (int oy = 0; oy < oh; oy++)
                {
                    int y = Math.Min(h - 1, oy * step);
                    for (int c = 0; c < colorCh; c++)
                    {
                        if (cmp == 0)
                        {
                            long roff = dataStart + 2 + c * planeBytes + (long)y * rowBytes;
                            rows[c] = src.ReadBytes(roff, rowBytes);
                            if (rows[c].Length < rowBytes) return null;
                        }
                        else
                        {
                            int idx = c * h + y;
                            byte[] packed = src.ReadBytes(rowOffsets[idx], rowLengths[idx]);
                            rows[c] = UnpackBits(packed, rowBytes);
                        }
                    }

                    for (int ox = 0; ox < ow; ox++)
                    {
                        int sx = Math.Min(w - 1, ox * step) * bytesPer;
                        int o = (oy * ow + ox) * 4;
                        byte r, g, bl;
                        if (colorCh == 1)
                        {
                            r = g = bl = rows[0][sx];
                        }
                        else if (colorCh == 3)
                        {
                            r = rows[0][sx];
                            g = rows[1][sx];
                            bl = rows[2][sx];
                        }
                        else
                        {
                            int k = rows[3][sx];
                            r = (byte)((rows[0][sx] * k) / 255);
                            g = (byte)((rows[1][sx] * k) / 255);
                            bl = (byte)((rows[2][sx] * k) / 255);
                        }
                        pixels[o] = bl;
                        pixels[o + 1] = g;
                        pixels[o + 2] = r;
                        pixels[o + 3] = 255;
                    }
                }

                Marshal.Copy(pixels, 0, bd.Scan0, pixels.Length);
            }
            finally
            {
                bmp.UnlockBits(bd);
            }

            return bmp;
        }

        private static Bitmap DecodeAiOrPdfPreview(byte[] b)
        {
            string headText = Encoding.ASCII.GetString(b, 0, Math.Min(b.Length, 256 * 1024));
            int xmpStart = headText.IndexOf("<xmpGImg:image>", StringComparison.OrdinalIgnoreCase);
            if (xmpStart >= 0)
            {
                int valStart = xmpStart + "<xmpGImg:image>".Length;
                int xmpEnd = headText.IndexOf("</xmpGImg:image>", valStart, StringComparison.OrdinalIgnoreCase);
                if (xmpEnd > valStart)
                {
                    string b64 = headText.Substring(valStart, xmpEnd - valStart)
                        .Replace("&#xA;", "")
                        .Replace("\r", "")
                        .Replace("\n", "")
                        .Trim();
                    try
                    {
                        byte[] jpg = Convert.FromBase64String(b64);
                        using (var ms = new MemoryStream(jpg, false))
                        using (var img = Image.FromStream(ms))
                        {
                            return new Bitmap(img);
                        }
                    }
                    catch
                    {
                        // continue
                    }
                }
            }

            int limit = Math.Min(b.Length - 4, 2 * 1024 * 1024);
            for (int i = 0; i < limit; i++)
            {
                if (b[i] == 0xFF && b[i + 1] == 0xD8 && b[i + 2] == 0xFF && (b[i + 3] == 0xE0 || b[i + 3] == 0xE1 || b[i + 3] == 0xDB))
                {
                    for (int j = i + 32; j < Math.Min(b.Length - 1, i + 1024 * 1024); j++)
                    {
                        if (b[j] == 0xFF && b[j + 1] == 0xD9)
                        {
                            try
                            {
                                using (var ms = new MemoryStream(b, i, j + 2 - i, false))
                                using (var img = Image.FromStream(ms))
                                {
                                    if (img.Width >= 32 && img.Height >= 32)
                                    {
                                        return new Bitmap(img);
                                    }
                                }
                            }
                            catch
                            {
                                // try next
                            }
                            break;
                        }
                    }
                }
            }

            return null;
        }

        private static Bitmap FitBitmap(Bitmap src, int maxDim)
        {
            int longest = Math.Max(src.Width, src.Height);
            int w = src.Width;
            int h = src.Height;
            if (longest > maxDim && longest > 0)
            {
                double scale = (double)maxDim / longest;
                w = Math.Max(1, (int)Math.Round(src.Width * scale));
                h = Math.Max(1, (int)Math.Round(src.Height * scale));
            }
            var dst = new Bitmap(w, h, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(dst))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.Clear(Color.Transparent);
                g.DrawImage(src, 0, 0, w, h);
            }
            return dst;
        }
    }
}
