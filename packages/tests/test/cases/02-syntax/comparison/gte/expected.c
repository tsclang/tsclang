#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(5 >= 6);
    tsc_out_ch('\n');
    return 0;
}
