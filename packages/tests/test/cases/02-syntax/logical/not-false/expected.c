#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(!false);
    tsc_out_ch('\n');
    return 0;
}
