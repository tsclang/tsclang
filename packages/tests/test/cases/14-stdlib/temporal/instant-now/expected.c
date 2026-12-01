#include "runtime.h"
#include "std/temporal.h"

int main(void) {
    TSC_INIT();
    TscInstant now = tsc_instant_now();
    tsc_out_bool(now.epochNanoseconds > 0);
    tsc_out_ch('\n');
    return 0;
}
