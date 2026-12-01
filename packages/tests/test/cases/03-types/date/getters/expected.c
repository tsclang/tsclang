#include "runtime.h"

int main(void) {
    TSC_INIT();
    Date d = tsc_date_from_ms((int64_t)(1710936000000));
    tsc_out_i32(tsc_date_get_full_year(d));
    tsc_out_ch('\n');
    tsc_out_i32(tsc_date_get_month(d));
    tsc_out_ch('\n');
    tsc_out_i32(tsc_date_get_date(d));
    tsc_out_ch('\n');
    tsc_out_i32(tsc_date_get_hours(d));
    tsc_out_ch('\n');
    tsc_out_i32(tsc_date_get_minutes(d));
    tsc_out_ch('\n');
    tsc_out_i32(tsc_date_get_seconds(d));
    tsc_out_ch('\n');
    return 0;
}
