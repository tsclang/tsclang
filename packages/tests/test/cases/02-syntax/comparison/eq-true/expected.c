#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(5 == 5);
    tsc_out_ch('\n');
    return 0;
}
