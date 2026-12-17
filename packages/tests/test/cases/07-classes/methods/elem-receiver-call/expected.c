#include "runtime.h"
#include <stdlib.h>

typedef struct { String name; } Node;
typedef struct { int32_t x; } Pt;
typedef struct { Node * *data; size_t length; size_t capacity; } Array_Node;
typedef struct { Pt *data; size_t length; size_t capacity; } Array_Pt;

#define tsc_array_free_Node(arr) do { Array_Node *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) { if (_a_->data[_i_]) { Node_free(_a_->data[_i_]); tsc_free(_a_->data[_i_]); } } if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Node(arr, ...) do { Array_Node *_a_ = (arr); Node * _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Node **)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Node *)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)
#define tsc_array_free_Pt(arr) do { Array_Pt *_a_ = (arr); if (_a_->data && _a_->capacity > 0) _tsc_arr_data_free(_a_->data); _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Pt(arr, ...) do { Array_Pt *_a_ = (arr); Pt _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Pt*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Pt)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Node Node_new(String n) {
    Node self = {0};
    { String _tsc_tmp = n; tsc_string_retain(_tsc_tmp); tsc_string_release(self.name); self.name = _tsc_tmp; }
    return self;
}

static String Node_describe(const Node *self) {
    tsc_string_retain(self->name);
    return self->name;
}

static Pt Pt_new(int32_t v) {
    Pt self = {0};
    self.x = v;
    return self;
}

static int32_t Pt_add(const Pt *self, int32_t n) {
    return (int32_t)((uint32_t)self->x + (uint32_t)n);
}

static void Node_free(Node *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

int main(void) {
    TSC_INIT();
    Array_Node kids = {.data = NULL, .length = 0, .capacity = 0};
    Node *_heap_0 = (Node *)tsc_malloc(sizeof(Node));
    *_heap_0 = Node_new(STR_LIT("a"));
    tsc_array_push_Node(&kids, _heap_0);
    tsc_out_string(Node_describe(kids.data[0]));
    tsc_out_ch('\n');
    Array_Pt ps = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_push_Pt(&ps, Pt_new(7));
    tsc_out_i32(Pt_add(&ps.data[0], 5));
    tsc_out_ch('\n');
    tsc_array_free_Pt(&ps);
    tsc_array_free_Node(&kids);
    return 0;
}
