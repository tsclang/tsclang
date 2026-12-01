#include "runtime.h"

int main(void) {
    TSC_INIT();
    Date d = tsc_date_from_ms((int64_t)(1710936000000));
    tsc_out_i64(tsc_date_get_time(d));
    tsc_out_ch('\n');
    return 0;
}
