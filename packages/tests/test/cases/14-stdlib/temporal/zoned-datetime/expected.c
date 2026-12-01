#include "runtime.h"
#include "std/temporal.h"

int main(void) {
    TSC_INIT();
    TscZonedDateTime zdt = tsc_zoned_datetime_now(STR_LIT("UTC"));
    tsc_out_string(zdt.timeZone);
    tsc_out_ch('\n');
    return 0;
}
