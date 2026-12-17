#include "runtime.h"

uint16_t process(void) {
    uint16_t total = 0U;
    for (int16_t i = 0; i < 3; i++) {
        String _lit_0[] = {STR_LIT("a"), STR_LIT("b")};
        String *_d_1 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
        memcpy(_d_1, _lit_0, 2 * sizeof(String));
        Array_string parts = {.data = _d_1, .length = 2, .capacity = 2};
        total = total + parts.length;
        tsc_array_free_string(&parts);
    }
    return total;
}

int main(void) {
    TSC_INIT();
    tsc_out_u16(process());
    tsc_out_ch('\n');
    return 0;
}
