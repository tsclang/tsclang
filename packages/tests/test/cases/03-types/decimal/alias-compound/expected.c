#include "runtime.h"

typedef d32_t Money;

int main(void) {
    TSC_INIT();
    Money m = 15000;
    m = (d32_t)((uint32_t)m + (uint32_t)10000);
    m = tsc_mul_d32(m, 20000);
    return 0;
}
