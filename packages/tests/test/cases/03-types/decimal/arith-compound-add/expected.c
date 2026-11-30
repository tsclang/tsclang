#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = 15000;
    a = (d32_t)((uint32_t)a + (uint32_t)(d32_t)(1 * 10000.0));
    return 0;
}
