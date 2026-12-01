#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _lit_0[] = {STR_LIT("cherry"), STR_LIT("apple"), STR_LIT("banana")};
    Array_string arr = {.data = _lit_0, .length = 3, .capacity = 3};
    tsc_array_sort_string(&arr, NULL);
    tsc_out_string(arr.data[0]);
    tsc_out_ch('\n');
    tsc_out_string(arr.data[2]);
    tsc_out_ch('\n');
    return 0;
}
