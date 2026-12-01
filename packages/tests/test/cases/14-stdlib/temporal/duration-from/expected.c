#include "runtime.h"
#include "std/temporal.h"

int main(void) {
    TSC_INIT();
    TscDuration d = tsc_duration_from_hms(2, 30, 0);
    tsc_out_i32(d.hours);
    tsc_out_ch('\n');
    tsc_out_i32(d.minutes);
    tsc_out_ch('\n');
    return 0;
}
