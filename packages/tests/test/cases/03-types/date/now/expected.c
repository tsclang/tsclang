#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int64_t ts = tsc_date_now();
    tsc_out_bool(ts > 0);
    tsc_out_ch('\n');
    return 0;
}
