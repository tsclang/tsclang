#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscAsyncMutex mutex = tsc_async_mutex_create();
    tsc_out_bool(tsc_async_mutex_is_locked(&mutex));
    tsc_out_ch('\n');
    const bool locked = tsc_async_mutex_try_lock(&mutex);
    tsc_out_bool(locked);
    tsc_out_ch('\n');
    tsc_out_bool(tsc_async_mutex_is_locked(&mutex));
    tsc_out_ch('\n');
    tsc_async_mutex_unlock(&mutex);
    tsc_out_bool(tsc_async_mutex_is_locked(&mutex));
    tsc_out_ch('\n');
    return 0;
}
