#include "runtime.h"

static const int32_t SQLITE_OK = 0;

int main(void) {
    TSC_INIT();
    tsc_out_i32(SQLITE_OK);
    tsc_out_ch('\n');
    return 0;
}
