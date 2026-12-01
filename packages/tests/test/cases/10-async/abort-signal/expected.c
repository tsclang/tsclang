#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscAbortController controller = tsc_abort_controller_create();
    const TscAbortSignal *signal = controller.signal;
    tsc_out_bool(tsc_abort_signal_aborted(signal));
    tsc_out_ch('\n');
    tsc_abort_controller_abort(&controller);
    tsc_out_bool(tsc_abort_signal_aborted(signal));
    tsc_out_ch('\n');
    tsc_abort_controller_free(&controller);
    return 0;
}
