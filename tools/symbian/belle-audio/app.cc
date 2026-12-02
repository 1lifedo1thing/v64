// SPDX-License-Identifier: BSD-2-Clause
#include <e32base.h>
#include <e32debug.h>
#include <mdaaudiosampleplayer.h>

struct SStdEpocThreadCreateInfo {
    TAny* iHandle;
    TInt iType;
    TThreadFunction iFunction;
    TAny* iPtr;
};
IMPORT_C TInt SetupThreadHeap(TBool, SStdEpocThreadCreateInfo&) asm("_ZN8UserHeap15SetupThreadHeapEiR24SStdEpocThreadCreateInfo");

IMPORT_C void ExceptionsGlobals(TAny*) asm("_ZN23TCppRTExceptionsGlobalsC1Ev");

class CAudioTest : public MMdaAudioPlayerCallback {
public:
    CAudioTest() : iPlayer(NULL), iTimer(NULL), iStage(0), iError(0) {}
    ~CAudioTest() { delete iTimer; delete iPlayer; }
    TInt RunL() {
        iTimer = CPeriodic::NewL(CActive::EPriorityStandard);
        iPlayer = CMdaAudioPlayerUtility::NewFilePlayerL(_L("E:\\Transfer\\S6wave.wav"), *this);
        CActiveScheduler::Start();
        return iError;
    }
    void MapcInitComplete(TInt aError, const TTimeIntervalMicroSeconds& aDuration) override {
        RDebug::Printf("BELLEAUDIO: init=%d duration=%dms", aError, TInt(aDuration.Int64() / 1000));
        if (aError) { iError = aError; CActiveScheduler::Stop(); return; }
        iPlayer->SetVolume(iPlayer->MaxVolume() / 2);
        RDebug::Printf("BELLEAUDIO: play");
        iPlayer->Play();
        iTimer->Start(4000000, 3000000, TCallBack(&Tick, this));
    }
    void MapcPlayComplete(TInt aError) override {
        RDebug::Printf("BELLEAUDIO: complete=%d", aError);
        iError = aError;
        CActiveScheduler::Stop();
    }
private:
    static TInt Tick(TAny* aPtr) {
        CAudioTest& test = *static_cast<CAudioTest*>(aPtr);
        TTimeIntervalMicroSeconds position;
        const TInt status = test.iPlayer->GetPosition(position);
        if (test.iStage == 0) {
            test.iError = test.iPlayer->Pause();
            RDebug::Printf("BELLEAUDIO: pause=%d position=%dms status=%d", test.iError, TInt(position.Int64() / 1000), status);
            if (test.iError != KErrNone) {
                test.iTimer->Cancel();
                CActiveScheduler::Stop();
            }
        } else if (test.iStage == 1) {
            RDebug::Printf("BELLEAUDIO: resume position=%dms status=%d", TInt(position.Int64() / 1000), status);
            test.iPlayer->Play();
        } else if (test.iStage == 3) {
            RDebug::Printf("BELLEAUDIO: stop position=%dms status=%d", TInt(position.Int64() / 1000), status);
            test.iPlayer->Stop();
            test.iTimer->Cancel();
            CActiveScheduler::Stop();
        }
        ++test.iStage;
        return KErrNone;
    }
    CMdaAudioPlayerUtility* iPlayer;
    CPeriodic* iTimer;
    TInt iStage, iError;
};

extern "C" void RunAudioThread(TInt reason, SStdEpocThreadCreateInfo& info) {
    if (reason != 0 && reason != 1) User::Invariant();
    TUint64 globals[64];
    const TBool secondary = reason == 1;
    TInt error = SetupThreadHeap(secondary, info);
    if (error == KErrNone) ExceptionsGlobals(globals);
    if (error == KErrNone && secondary) error = info.iFunction(info.iPtr);
    else if (error == KErrNone) {
        User::InitProcess();
        CTrapCleanup* cleanup = CTrapCleanup::New();
        CActiveScheduler* scheduler = new CActiveScheduler;
        if (cleanup && scheduler) {
            CActiveScheduler::Install(scheduler);
            CAudioTest test;
            TRAPD(leave, error = test.RunL());
            if (leave) {
                RDebug::Printf("BELLEAUDIO: leave=%d", leave);
                error = leave;
            }
        } else error = KErrNoMemory;
        delete scheduler;
        delete cleanup;
    }
    User::Exit(error);
}
