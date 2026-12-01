#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool x = true;
    tsc_out_bool(x);
    tsc_out_ch('\n');
    return 0;
}
