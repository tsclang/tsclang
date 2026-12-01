#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(4 == 2 + 2);
    tsc_out_ch('\n');
    return 0;
}
