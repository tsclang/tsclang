#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(NULL == NULL);
    tsc_out_ch('\n');
    tsc_out_bool(NULL != NULL);
    tsc_out_ch('\n');
    return 0;
}
