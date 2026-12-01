#include "runtime.h"
#include "std/temporal.h"

int main(void) {
    TSC_INIT();
    TscPlainDate d = tsc_plain_date_from(2024, 3, 15);
    tsc_out_i32(d.year);
    tsc_out_ch('\n');
    tsc_out_i32(d.month);
    tsc_out_ch('\n');
    tsc_out_i32(d.day);
    tsc_out_ch('\n');
    return 0;
}
