#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("a"), STR_LIT("b"), STR_LIT("c"), STR_LIT("d")};
    Array_string arr = {.data = _lit_0, .length = 4, .capacity = 4};
    Array_string arr2 = tsc_array_to_spliced_string(arr, 1, 2, STR_LIT("x"), STR_LIT("y"));
    tsc_out_u64((uint64_t)arr2.length);
    tsc_out_ch('\n');
    tsc_out_string(arr2.data[1]);
    tsc_out_ch('\n');
    return 0;
}
