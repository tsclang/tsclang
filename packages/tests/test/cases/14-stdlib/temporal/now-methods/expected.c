#include "runtime.h"
#include "std/temporal.h"

int main(void) {
    TSC_INIT();
    TscPlainDate d = tsc_now_plain_date(STR_LIT("UTC"));
    tsc_out_bool(d.year > 2020);
    tsc_out_ch('\n');
    TscInstant i = tsc_instant_now();
    tsc_out_bool(i.epochNanoseconds > 0);
    tsc_out_ch('\n');
    return 0;
}
