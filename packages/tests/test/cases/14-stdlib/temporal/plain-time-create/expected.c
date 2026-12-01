#include "runtime.h"
#include "std/temporal.h"

int main(void) {
    TSC_INIT();
    TscPlainTime t = tsc_plain_time_from(14, 30, 0);
    tsc_out_i32(t.hour);
    tsc_out_ch('\n');
    tsc_out_i32(t.minute);
    tsc_out_ch('\n');
    return 0;
}
