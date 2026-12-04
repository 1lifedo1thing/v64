// SPDX-License-Identifier: BSD-2-Clause
// Belle's file server owns the mounted E: volume. Publish a new file only
// after its complete contents reach disk. A repeated delivery compares the
// existing bytes and leaves that file in place.
_LIT(KTransferDirectory, "E:\\Transfer\\");
_LIT(KTransferInstallDirectory, "E:\\INSTALL\\");
_LIT(KTransferPrivate, "E:\\private\\e0860531\\");
_LIT(KTransferTemp, "E:\\private\\e0860531\\transfer.tmp");

_LIT(KTransferWindow, "Z:\\resource\\v86_transfer.bin");
const TInt KWindowBytes = 256 * 1024;

class TTransfer {
public:
    explicit TTransfer(RFs& files) : iFiles(files), iActive(EFalse), iNew(EFalse), iSize(0), iAt(0) {}
    ~TTransfer() { Cancel(); }

    TInt Command(const TDesC8& packet) {
        if (packet.Length() != 512) return KErrArgument;
        const TUint8* p = packet.Ptr();
        const TUint32 pos = p[4] | (TUint32(p[5]) << 8) | (TUint32(p[6]) << 16) | (TUint32(p[7]) << 24);
        const TInt count = p[8] | (p[9] << 8);
        if (p[2] == 1) {
            const TInt error = Begin(p, pos, count);
            if (!error && p[508] == 'V' && p[509] == '8' && p[510] == '6' && p[511] == 'B' &&
                iWindow.Open(iFiles, KTransferWindow, EFileRead | EFileShareReadersOnly) == KErrNone)
                return KWindowBytes;
            return error;
        }
        if (p[2] == 4) { Cancel(); return KErrNone; }
        if (!iActive) return KErrNotReady;
        TInt error = KErrArgument;
        if (p[2] == 2 && pos == TUint32(iAt) && count > 0 && count <= 502 && count <= iSize - iAt) {
            const TPtrC8 data(p + 10, count);
            if (iNew) error = iFile.Write(data);
            else {
                TBuf8<502> saved;
                error = iFile.Read(saved, count);
                if (!error && saved.Compare(data)) error = KErrAlreadyExists;
            }
            if (!error) iAt += count;
        } else if (p[2] == 5 && iWindow.SubSessionHandle() && pos == TUint32(iAt)) {
            const TUint32 n = count | (TUint32(p[10]) << 16) | (TUint32(p[11]) << 24);
            if (n && n <= KWindowBytes && n <= TUint32(iSize - iAt)) {
                RBuf8 data;
                error = data.Create(n);
                if (!error) error = iWindow.Read(0, data, n);
                if (!error && data.Length() != TInt(n)) error = KErrCorrupt;
                if (!error && iNew) error = iFile.Write(data);
                else if (!error) {
                    RBuf8 saved;
                    error = saved.Create(n);
                    if (!error) error = iFile.Read(saved);
                    if (!error && saved.Compare(data)) error = KErrAlreadyExists;
                    saved.Close();
                }
                data.Close();
                if (!error) iAt += n;
            }
        } else if (p[2] == 3 && iAt == iSize) {
            error = iNew ? iFile.Flush() : KErrNone;
            iFile.Close();
            if (!error && iNew) error = iFiles.Rename(KTransferTemp, iPath);
            Cancel();
        }
        if (error) Cancel();
        return error;
    }

private:
    TInt Directory(const TDesC& path) {
        const TInt status = iFiles.MkDirAll(path);
        return status == KErrAlreadyExists ? KErrNone : status;
    }
    void Cancel() {
        iFile.Close();
        if (iNew) iFiles.Delete(KTransferTemp);
        iWindow.Close();
        iActive = iNew = EFalse;
    }
    TInt Begin(const TUint8* p, TUint32 size, TInt units) {
        Cancel();
        if (size > KMaxTInt || p[3] > 1 || units <= 0 || units > 251) return KErrArgument;
        const TDesC& dir = p[3] ? static_cast<const TDesC&>(KTransferInstallDirectory()) :
                                   static_cast<const TDesC&>(KTransferDirectory());
        iPath.Copy(dir);
        if (units > iPath.MaxLength() - iPath.Length()) return KErrBadName;
        for (TInt n = 0; n < units; ++n) {
            const TUint ch = p[10 + 2*n] | (p[11 + 2*n] << 8);
            if (ch < 32 || ch == ':' || ch == '/' || ch == '\\' || ch == '*' || ch == '?' ||
                ch == '"' || ch == '<' || ch == '>' || ch == '|' ||
                (n == 0 && ch == ' ') || (n == units-1 && (ch == '.' || ch == ' '))) return KErrBadName;
            iPath.Append(TChar(ch));
        }
        TInt error = Directory(dir);
        if (error) return error;
        error = iFile.Open(iFiles, iPath, EFileRead | EFileShareReadersOnly);
        iSize = static_cast<TInt>(size);
        iAt = 0;
        if (error == KErrNotFound) {
            error = Directory(KTransferPrivate);
            if (!error) error = iFile.Replace(iFiles, KTransferTemp, EFileWrite | EFileShareExclusive);
            iNew = !error;
        } else if (!error) {
            TInt oldSize = 0;
            error = iFile.Size(oldSize);
            if (!error && oldSize != iSize) error = KErrAlreadyExists;
        }
        if (error) Cancel();
        else iActive = ETrue;
        return error;
    }
    RFs& iFiles;
    RFile iWindow;
    RFile iFile;
    TFileName iPath;
    TBool iActive, iNew;
    TInt iSize, iAt;
};
