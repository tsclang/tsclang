#include "runtime.h"

int main(void) {
    TSC_INIT();
    bool b = false;
    tsc_out_bool(b);
    tsc_out_ch('\n');
    return 0;
}
